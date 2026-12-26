//! qn: a coding agent in the terminal that works with any model.
//!
//! This launcher picks the model, starts what that model needs (llama.cpp for a local GGUF, and the
//! local SearXNG web search), runs the agent (Pi, or Qwen Code), and stops everything it started
//! when the agent exits, whether by /quit, Ctrl-D, a closed terminal or a kill.
//!
//!   qn                       agent in the current folder, on your default model
//!   qn "task"                one task, then exit (read-only unless -y)
//!   qn -y "task"             one task, auto-approving edits and commands (the deny list still applies)
//!   qn -m <provider/model>   pick the model: local, anthropic/..., openai/..., ollama/..., lmstudio/...
//!   qn -m local/<name>       any GGUF in ~/models (QN_MODELS_DIR) by part of its name, or -m /path/model.gguf
//!   qn --fast                local model with a short thinking budget; also --ctx, --think, --spec, --idle
//!   qn models [search]       list the models you can use right now
//!   qn login <provider>      sign in or save an API key (stored by Pi)
//!   qn logout <provider>
//!   qn doctor                check the setup and say what to fix
//!   qn qwen [...]            the local model in Qwen Code instead of Pi
//!   qn chat ["question"]     plain chat with the local model, no tools
//!
//! Settings come from ~/.config/qn/env; the same names in the environment win:
//!   QN_MODEL, QN_DEFAULT_MODEL, QN_CTX (number or auto), QN_FREE_GB, QN_THINK, QN_REASONING.

use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitCode, Stdio};
use std::sync::atomic::{AtomicI32, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};

const PORT: u16 = 8791;
const SEARCH_PORT: u16 = 8792;
const DEFAULT_CTX: &str = "65536";
const DEFAULT_THINK: &str = "1024";
const FAST_THINK: &str = "256"; // --fast: a short thinking budget, so replies start sooner

// ---- small helpers ----------------------------------------------------------------------------

fn home() -> PathBuf {
    PathBuf::from(env::var("HOME").unwrap_or_else(|_| ".".into()))
}

fn die(msg: impl AsRef<str>) -> ! {
    eprintln!("qn: {}", msg.as_ref());
    std::process::exit(1)
}

fn on_path(bin: &str) -> bool {
    env::var_os("PATH")
        .map(|p| env::split_paths(&p).any(|d| d.join(bin).is_file()))
        .unwrap_or(false)
}

fn is_exec(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    fs::metadata(p).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
}

/// GET http://127.0.0.1:<port><path>; returns (status, body). No dependencies, short timeouts.
fn http_get(port: u16, path: &str) -> Option<(u16, String)> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(400)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").ok()?;
    let mut buf = String::new();
    s.read_to_string(&mut buf).ok()?;
    let status = buf.split_whitespace().nth(1)?.parse().ok()?;
    let body = buf.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    Some((status, body))
}

fn http_ok(port: u16, path: &str) -> bool {
    matches!(http_get(port, path), Some((200, _)))
}

/// First integer value of `"key":` in a JSON text (enough for llama-server's /props).
fn json_int(text: &str, key: &str) -> Option<u64> {
    let pat = format!("\"{key}\"");
    let at = text.find(&pat)? + pat.len();
    let rest = text[at..].trim_start().strip_prefix(':')?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// Reads KEY=value lines (quotes and trailing # comments allowed) from ~/.config/qn/env.
fn read_env_file(path: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(text) = fs::read_to_string(path) else { return out };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else { continue };
        let v = v.trim();
        let v = if let Some(q) = v.strip_prefix('"') {
            q.split('"').next().unwrap_or("").to_string()
        } else if let Some(q) = v.strip_prefix('\'') {
            q.split('\'').next().unwrap_or("").to_string()
        } else {
            v.split(" #").next().unwrap_or("").trim().to_string()
        };
        let v = v.replace("$HOME", &home().to_string_lossy());
        let v = match v.strip_prefix("~/") {
            Some(rest) => home().join(rest).to_string_lossy().into_owned(),
            None => v,
        };
        out.insert(k.trim().to_string(), v);
    }
    out
}

struct Settings {
    file: HashMap<String, String>,
}

impl Settings {
    /// The environment wins over the file, even when it is set to an empty value.
    fn get(&self, key: &str) -> Option<String> {
        match env::var(key) {
            Ok(v) => Some(v),
            Err(_) => self.file.get(key).cloned(),
        }
    }
    fn get_nonempty(&self, key: &str) -> Option<String> {
        self.get(key).filter(|v| !v.is_empty())
    }
}

struct Paths {
    pi: PathBuf,
    qwen: PathBuf,
    state: PathBuf,
    sx_py: PathBuf,
    sx_conf: PathBuf,
}

impl Paths {
    fn new() -> Self {
        let share = home().join(".local/share/qn");
        Paths {
            pi: share.join("pi/node_modules/.bin/pi"),
            qwen: share.join("node_modules/.bin/qwen"),
            state: home().join(".local/state/qn"),
            sx_py: share.join("searxng-venv/bin/python"),
            sx_conf: home().join(".config/qn/searxng.yml"),
        }
    }
}

fn gguf_ok(path: &Path) -> bool {
    let mut magic = [0u8; 4];
    fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok() && &magic == b"GGUF"
}

fn model_running() -> bool {
    Command::new("pgrep")
        .args(["-qf", "llama-(cli|server) .*-m "])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

// ---- signals -----------------------------------------------------------------------------------

static GOT_SIGNAL: AtomicI32 = AtomicI32::new(0);

extern "C" fn on_signal(sig: libc::c_int) {
    GOT_SIGNAL.store(sig, Ordering::SeqCst);
}

fn install_signal_handlers() {
    unsafe {
        // Ctrl-C belongs to the agent (it cancels a reply there); qn itself keeps running.
        libc::signal(libc::SIGINT, libc::SIG_IGN);
        let h = on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t;
        libc::signal(libc::SIGTERM, h);
        libc::signal(libc::SIGHUP, h);
    }
}

/// Children start with default signal handling (qn ignores SIGINT; they must not inherit that).
fn default_signals(cmd: &mut Command) -> &mut Command {
    unsafe {
        cmd.pre_exec(|| {
            libc::signal(libc::SIGINT, libc::SIG_DFL);
            libc::signal(libc::SIGTERM, libc::SIG_DFL);
            libc::signal(libc::SIGHUP, libc::SIG_DFL);
            Ok(())
        })
    }
}

// ---- background services -----------------------------------------------------------------------

/// Services qn started. Each runs in its own process group, so Ctrl-C in the agent does not reach
/// it; all are stopped when this value is dropped (TERM, then KILL after 3 seconds).
#[derive(Default)]
struct Services(Vec<Child>);

impl Services {
    fn spawn(&mut self, mut cmd: Command, log: &Path) -> io::Result<u32> {
        let out = fs::File::create(log)?;
        let err = out.try_clone()?;
        default_signals(&mut cmd);
        let child = cmd.process_group(0).stdin(Stdio::null()).stdout(out).stderr(err).spawn()?;
        let pid = child.id();
        self.0.push(child);
        Ok(pid)
    }
    fn alive(&mut self, pid: u32) -> bool {
        self.0.iter_mut().find(|c| c.id() == pid).map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false)
    }
}

impl Services {
    fn term_all(&self) {
        for c in &self.0 {
            unsafe { libc::kill(c.id() as i32, libc::SIGTERM) };
        }
    }
}

impl Drop for Services {
    fn drop(&mut self) {
        self.term_all();
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end && self.0.iter_mut().any(|c| matches!(c.try_wait(), Ok(None))) {
            sleep(Duration::from_millis(100));
        }
        for c in &mut self.0 {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

// ---- doctor ------------------------------------------------------------------------------------

fn doctor(s: &Settings, p: &Paths) -> ExitCode {
    let ok = |m: String| println!("  \x1b[32mok\x1b[0m   {m}");
    let broken = std::cell::Cell::new(false); // something to fix: doctor exits 1
    let fix = |m: String| {
        broken.set(true);
        println!("  \x1b[31mfix\x1b[0m  {m}")
    };
    let note = |m: String| println!("  \x1b[33m--\x1b[0m   {m}");
    let run = |cmd: &str, args: &[&str]| -> Option<String> {
        let o = Command::new(cmd).args(args).stderr(Stdio::piped()).output().ok()?;
        Some(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    };
    println!("qn doctor");
    match run("node", &["-p", "process.versions.node"]) {
        Some(v) if v.trim().split('.').next().and_then(|m| m.parse::<u32>().ok()).unwrap_or(0) >= 22 => ok(format!("node {}", v.trim())),
        _ => fix("Node 22+ needed".into()),
    }
    if is_exec(&p.pi) {
        ok(format!("Pi {}", run(p.pi.to_str().unwrap(), &["--version"]).unwrap_or_default().trim()));
    } else {
        fix("Pi missing: run install.sh".into());
    }
    if on_path("llama-server") {
        let v = run("llama-server", &["--version"]).unwrap_or_default();
        let ver = v.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("?").to_string();
        ok(format!("llama.cpp {ver}"));
    } else {
        note("llama.cpp not installed (only needed for local GGUF models)".into());
    }
    let ram_gb = run("sysctl", &["-n", "hw.memsize"]).and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(0) >> 30;
    match s.get_nonempty("QN_MODEL").map(PathBuf::from) {
        Some(m) if gguf_ok(&m) => {
            let gb = fs::metadata(&m).map(|x| x.len()).unwrap_or(0) >> 30;
            let name = m.file_name().unwrap_or_default().to_string_lossy().into_owned();
            if gb + 3 <= ram_gb * 2 / 3 {
                ok(format!("local model {name} ({gb} GB of {ram_gb} GB RAM)"));
            } else {
                note(format!("local model {name} is {gb} GB on {ram_gb} GB RAM: tight, use a smaller quant or QN_CTX=auto"));
            }
        }
        Some(m) => fix(format!("QN_MODEL is not a complete GGUF file: {}", m.display())),
        None => note("no local model (set QN_MODEL in ~/.config/qn/env), cloud only".into()),
    }
    if model_running() {
        note("a local model is running now (another qn tab?)".into());
    }
    if is_exec(&p.sx_py) && p.sx_conf.is_file() {
        ok("web search (SearXNG) installed".into());
    } else {
        fix("web search missing: run install.sh".into());
    }
    for (name, port) in [("ollama", 11434), ("lmstudio", 1234), ("llama", 9931)] {
        if http_ok(port, "/v1/models") {
            ok(format!("found {name} on port {port} (use: qn -m {name}/<model>)"));
        }
    }
    let listed = Command::new(&p.pi).arg("--list-models").current_dir(env::temp_dir()).stderr(Stdio::null()).output();
    let mut providers: Vec<String> = listed
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            let good = f.len() >= 5 && f[0] != "provider" && f[0] != "local" && matches!(f[4], "yes" | "no")
                && f[0].chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
            good.then(|| f[0].to_string())
        })
        .collect();
    providers.sort();
    providers.dedup();
    if providers.is_empty() {
        note("no cloud provider signed in (qn login <provider>)".into());
    } else {
        ok(format!("providers ready: {}", providers.join(" ")));
    }
    let default = s.get_nonempty("QN_DEFAULT_MODEL").unwrap_or_else(|| if s.get_nonempty("QN_MODEL").is_some() { "local".into() } else { "none set".into() });
    ok(format!("default model: {default}"));
    if broken.get() { ExitCode::FAILURE } else { ExitCode::SUCCESS }
}

// ---- main --------------------------------------------------------------------------------------

#[derive(PartialEq)]
enum Agent {
    Pi,
    Qwen,
    Chat,
}

fn main() -> ExitCode {
    let s = Settings { file: read_env_file(&home().join(".config/qn/env")) };
    let p = Paths::new();
    let _ = fs::create_dir_all(&p.state);
    let mut argv: Vec<String> = env::args().skip(1).collect();

    // Commands that start nothing.
    match argv.first().map(String::as_str) {
        Some("models") => {
            if let Some(m) = s.get_nonempty("QN_MODEL") {
                let stem = Path::new(&m).file_stem().unwrap_or_default().to_string_lossy().into_owned();
                println!("local  {stem}  (your GGUF, started by qn)");
            }
            for g in find_ggufs(&model_dirs(&s)) {
                let gb = fs::metadata(&g).map(|m| m.len()).unwrap_or(0) as f64 / (1u64 << 30) as f64;
                println!("local/{}  ({gb:.1} GB, in {})", stem_of(&g), g.parent().unwrap_or(Path::new("")).display());
            }
            let err = Command::new(&p.pi).arg("--list-models").args(&argv[1..]).exec();
            die(format!("cannot run Pi: {err}"));
        }
        Some("login") => {
            if argv.len() < 2 {
                die("usage: qn login <provider>   (e.g. anthropic, openai, google, openrouter)");
            }
            let err = Command::new(&p.pi).args(["auth", "login"]).args(&argv[1..]).exec();
            die(format!("cannot run Pi: {err}"));
        }
        Some("logout") => {
            let err = Command::new(&p.pi).args(["auth", "logout"]).args(&argv[1..]).exec();
            die(format!("cannot run Pi: {err}"));
        }
        Some("doctor") => return doctor(&s, &p),
        Some("-h" | "--help" | "help") => {
            println!("{}", include_str!("help.txt"));
            return ExitCode::SUCCESS;
        }
        Some("--version" | "-V") => {
            println!("qn {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        _ => {}
    }

    // Which agent and model.
    let agent = match argv.first().map(String::as_str) {
        Some("chat") => { argv.remove(0); Agent::Chat }
        Some("qwen") => { argv.remove(0); Agent::Qwen }
        _ => Agent::Pi,
    };
    let (mut yes, mut want, mut rest) = (false, None::<String>, Vec::new());
    let (mut fast, mut flags) = (false, Vec::<(String, String)>::new());
    let mut it = argv.into_iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "-y" => yes = true,
            "-m" | "--model" => want = Some(it.next().unwrap_or_else(|| die("-m needs a model, e.g. -m local or -m ollama/qwen3-coder"))),
            _ if a.starts_with("--model=") => want = Some(a["--model=".len()..].to_string()),
            "--fast" => fast = true,
            "--ctx" | "--think" | "--spec" | "--idle" => {
                let v = it.next().unwrap_or_else(|| die(format!("{a} needs a value")));
                flags.push((a, v));
            }
            _ => match a.split_once('=') {
                Some((k, v)) if setting_for(k).is_some() => flags.push((k.to_string(), v.to_string())),
                _ => rest.push(a),
            },
        }
    }
    // Flags win over the environment and the config file: they become the same QN_ settings.
    if fast && !flags.iter().any(|(k, _)| k == "--think") {
        flags.push(("--think".into(), FAST_THINK.into()));
    }
    for (flag, value) in &flags {
        if let Err(e) = check_flag(flag, value) {
            die(e);
        }
        unsafe { env::set_var(setting_for(flag).unwrap(), value) };
    }
    let mut gguf = s.get_nonempty("QN_MODEL").map(PathBuf::from);
    let mut want = want.or_else(|| s.get_nonempty("QN_DEFAULT_MODEL")).or_else(|| gguf.as_ref().map(|_| "local".into()));
    // Any installed GGUF: -m /path/model.gguf, or -m local/<part of its name> from the models folders.
    if let Some(w) = want.clone() {
        let named = w.strip_prefix("local/").filter(|n| !n.is_empty() && *n != "local");
        if w.ends_with(".gguf") && named.is_none() {
            gguf = Some(match w.strip_prefix("~/") {
                Some(rest) => home().join(rest),
                None => PathBuf::from(&w),
            });
            want = Some("local".into());
        } else if let Some(name) = named {
            gguf = Some(pick_gguf(name, &find_ggufs(&model_dirs(&s))).unwrap_or_else(|e| die(e)));
            want = Some("local".into());
        }
    }
    let local = agent != Agent::Pi || matches!(&want, Some(w) if w == "local" || w.starts_with("local/"));
    unsafe { env::set_var("QN_VERSION", env!("CARGO_PKG_VERSION")) };
    // The agent's add-ons read these from the environment, so pass on what the config file says.
    for key in ["QN_REASONING", "QN_READ_LINES", "QN_RTK", "QN_DISCOVER", "QN_REPEAT_GUARD", "QN_TRIM", "QN_DIAGNOSE", "QN_CMD_TIMEOUT"] {
        if let Some(v) = s.get(key) {
            unsafe { env::set_var(key, v) };
        }
    }
    if yes {
        unsafe { env::set_var("QN_MODE", "yolo") };
    }

    let think = s.get_nonempty("QN_THINK").unwrap_or_else(|| DEFAULT_THINK.into());
    let mut model_args: Vec<String> = Vec::new();
    if local {
        for bin in ["llama-cli", "llama-server"] {
            if !on_path(bin) {
                die(format!("{bin} not found (brew install llama.cpp)"));
            }
        }
        let g = gguf.clone().unwrap_or_else(|| die("no local model: set QN_MODEL in ~/.config/qn/env to a .gguf file, or pick a cloud model with -m"));
        if !g.is_file() {
            die(format!("model file not found: {}", g.display()));
        }
        if !gguf_ok(&g) {
            die(format!("not a GGUF file (or still downloading): {}", g.display()));
        }
        model_args = vec!["-m".into(), g.to_string_lossy().into(), "-ngl".into(), "99".into(), "-fa".into(), "on".into(),
            "--jinja".into(), "--reasoning-budget".into(), think, "--offline".into()];
    }

    // qn chat: plain chat, in this process.
    if agent == Agent::Chat {
        let mut cmd = Command::new("llama-cli");
        cmd.args(&model_args).args(["-c", "16384", "-lv", "1"]);
        if !rest.is_empty() {
            cmd.args(["-st", "-p", &rest.join(" ")]);
        }
        let err = cmd.exec();
        die(format!("cannot run llama-cli: {err}"));
    }

    if !on_path("node") {
        die("node not found (the agent needs Node 22+)");
    }
    if !is_exec(&p.pi) {
        die(format!("Pi not found at {} (run install.sh)", p.pi.display()));
    }
    if agent == Agent::Qwen && !is_exec(&p.qwen) {
        die(format!("Qwen Code not found at {} (run install.sh)", p.qwen.display()));
    }

    install_signal_handlers();
    let mut services = Services::default();
    let mut server = None;

    if local {
        if model_running() {
            die("a local model is already running in another tab. Close it first (two copies rarely fit in memory).");
        }
        // Whatever already listens there would answer our health check and get the agent's prompts.
        if TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], PORT)), Duration::from_millis(400)).is_ok() {
            die(format!("port {PORT} is already in use by another program. Stop it first (see: lsof -i :{PORT})."));
        }
        let ctx = s.get_nonempty("QN_CTX").unwrap_or_else(|| DEFAULT_CTX.into());
        let mut cmd = Command::new("llama-server");
        cmd.args(&model_args);
        if ctx == "auto" {
            let free_gb: u64 = s.get_nonempty("QN_FREE_GB").and_then(|v| v.parse().ok()).unwrap_or(6);
            cmd.args(["--fit", "on", "--fit-target", &(free_gb * 1024).to_string(), "--fit-ctx", "8192"]);
        } else {
            cmd.args(["-c", &ctx]);
        }
        cmd.args(["-np", "1", "-ctk", "q8_0", "-ctv", "q8_0", "--host", "127.0.0.1", "--port", &PORT.to_string(), "-a", "local"]);
        // Unload the model after QN_IDLE quiet seconds (default 300) so an open but idle chat keeps the Mac light;
        // the next message loads it again. 0 keeps it loaded.
        if let Some(idle) = idle_seconds(s.get_nonempty("QN_IDLE").as_deref()) {
            cmd.args(["--sleep-idle-seconds", &idle.to_string()]);
        }
        let spec = speculation(s.get_nonempty("QN_SPEC").as_deref(), gguf.as_deref());
        if spec != "none" {
            cmd.args(["--spec-type", &spec]);
        }
        let pid = services.spawn(cmd, &p.state.join("server.log")).unwrap_or_else(|e| die(format!("cannot start llama-server: {e}")));
        server = Some(pid);
        let name = gguf.as_ref().and_then(|g| g.file_stem()).unwrap_or_default().to_string_lossy().into_owned();
        unsafe {
            env::set_var("QN_LOCAL_URL", format!("http://127.0.0.1:{PORT}/v1"));
            env::set_var("QN_LOCAL_ID", "local");
            env::set_var("QN_LOCAL_NAME", name);
        }
        if want.as_deref().is_none_or(|w| w == "local") {
            want = Some("local/local".into());
        }
    }
    if is_exec(&p.sx_py) && p.sx_conf.is_file() && !http_ok(SEARCH_PORT, "/healthz") {
        let mut cmd = Command::new(&p.sx_py);
        cmd.args(["-m", "searx.webapp"]).current_dir(&p.state).env("SEARXNG_SETTINGS_PATH", &p.sx_conf);
        if let Err(e) = services.spawn(cmd, &p.state.join("searxng.log")) {
            eprintln!("qn: web search not started: {e}");
        }
    }

    if let Some(pid) = server {
        eprint!("Loading model...");
        let _ = io::stderr().flush();
        while !http_ok(PORT, "/health") {
            if GOT_SIGNAL.load(Ordering::SeqCst) != 0 {
                return ExitCode::from(143);
            }
            if !services.alive(pid) {
                eprintln!();
                let log = fs::read_to_string(p.state.join("server.log")).unwrap_or_default();
                for l in log.lines().rev().take(5).collect::<Vec<_>>().into_iter().rev() {
                    eprintln!("{l}");
                }
                drop(services); // die() exits at once, so stop what we started first
                die(format!("the model server failed to start (log: {})", p.state.join("server.log").display()));
            }
            sleep(Duration::from_millis(300));
        }
        eprint!("\r\x1b[K");
        // Tell the agent the context the server really has (matters for QN_CTX=auto).
        let n_ctx = http_get(PORT, "/props").and_then(|(_, b)| json_int(&b, "n_ctx"));
        let ctx = n_ctx.map(|n| n.to_string()).or_else(|| s.get_nonempty("QN_CTX").filter(|c| c != "auto")).unwrap_or_else(|| DEFAULT_CTX.into());
        unsafe { env::set_var("QN_CTX", ctx) };
    }

    // Run the agent.
    let mut cmd;
    if agent == Agent::Qwen {
        cmd = Command::new(&p.qwen);
        if yes {
            cmd.args(["--approval-mode", "yolo"]);
        }
        cmd.args(&rest);
    } else {
        cmd = Command::new(&p.pi);
        if let Some(w) = &want {
            cmd.args(["--model", w]);
        }
        if !rest.is_empty() && !rest[0].starts_with('-') {
            cmd.args(["-p", &rest.join(" ")]); // qn "task": one task, then exit
        } else {
            cmd.args(&rest);
        }
    }
    // Note what the agent's commands start, to stop what they leave running (QN_KEEP_BG=1: leave it).
    let mut background = (s.get("QN_KEEP_BG").as_deref() != Some("1")).then(|| Background::new(&p.state));
    if background.as_ref().is_some_and(|b| b.attach(&mut cmd).is_err()) {
        background = None;
    }
    default_signals(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            drop(services);
            die(format!("cannot start the agent: {e}"))
        }
    };
    let mut tick = 0u32;
    let code = loop {
        tick += 1;
        if tick.is_multiple_of(10)
            && let Some(b) = background.as_mut()
        {
            b.poll();
        }
        match child.try_wait() {
            Ok(Some(st)) => break st.code().unwrap_or(1),
            Ok(None) => {}
            Err(_) => break 1,
        }
        let sig = GOT_SIGNAL.load(Ordering::SeqCst);
        if sig != 0 {
            // Stop the agent and the servers together; force the agent after 3 seconds.
            services.term_all();
            unsafe { libc::kill(child.id() as i32, libc::SIGTERM) };
            let end = Instant::now() + Duration::from_secs(3);
            while Instant::now() < end && matches!(child.try_wait(), Ok(None)) {
                sleep(Duration::from_millis(100));
            }
            let _ = child.kill();
            let _ = child.wait();
            break 128 + sig;
        }
        sleep(Duration::from_millis(100));
    };
    if let Some(mut b) = background {
        let n = b.stop();
        if n > 0 {
            eprintln!("qn: stopped {n} background process{} the agent left running (QN_KEEP_BG=1 keeps them)", if n == 1 { "" } else { "es" });
        }
    }
    drop(services);
    ExitCode::from(code.clamp(0, 255) as u8)
}

/// Sourced by every bash the agent starts (BASH_ENV). Pi runs each command in its own process group,
/// led by that bash, so the group id is the bash's pid: note it. Nested shells are not noted.
const TRACK_SH: &str = r#"if [ -n "$QN_BG_FILE" ] && [ "$(ps -o pgid= -p $$ 2>/dev/null | tr -d ' ')" = "$$" ]; then echo $$ >> "$QN_BG_FILE"; fi
unset BASH_ENV
if [ -n "$QN_BASH_ENV" ] && [ -r "$QN_BASH_ENV" ]; then . "$QN_BASH_ENV"; fi
"#;

/// (pid, process group) rows of `ps -Ao pid=,pgid=` that belong to one of these groups.
fn members(ps: &str, groups: &std::collections::HashSet<i32>) -> Vec<(i32, i32)> {
    ps.lines()
        .filter_map(|l| {
            let mut f = l.split_whitespace();
            Some((f.next()?.parse().ok()?, f.next()?.parse().ok()?))
        })
        .filter(|(_, g)| groups.contains(g))
        .collect()
}

/// The process groups of the commands the agent ran, so what they left running (a dev server, a
/// watcher) is stopped when qn exits: those processes and nothing else. A group with no process left
/// is forgotten at once, so a process id reused later by another program is never taken for ours.
struct Background {
    file: PathBuf,
    script: PathBuf,
    read: usize,
    groups: std::collections::HashSet<i32>,
}

impl Background {
    fn new(state: &Path) -> Self {
        let id = std::process::id();
        Background { file: state.join(format!("bg-{id}.txt")), script: state.join(format!("bg-{id}.sh")), read: 0, groups: Default::default() }
    }
    /// Sets the agent up to note each command's process group.
    fn attach(&self, cmd: &mut Command) -> io::Result<()> {
        fs::write(&self.script, TRACK_SH)?;
        fs::write(&self.file, "")?;
        if let Some(theirs) = env::var_os("BASH_ENV") {
            cmd.env("QN_BASH_ENV", theirs);
        }
        cmd.env("BASH_ENV", &self.script).env("QN_BG_FILE", &self.file);
        Ok(())
    }
    fn live(&self) -> Vec<(i32, i32)> {
        let out = Command::new("ps").args(["-Ao", "pid=,pgid="]).stderr(Stdio::null()).output();
        members(&out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default(), &self.groups)
    }
    /// Takes in newly noted groups and forgets the ones that have ended.
    fn poll(&mut self) -> Vec<(i32, i32)> {
        let text = fs::read_to_string(&self.file).unwrap_or_default();
        let mine = unsafe { libc::getpgrp() };
        for g in text.lines().skip(self.read).filter_map(|l| l.trim().parse::<i32>().ok()) {
            if g > 1 && g != mine {
                self.groups.insert(g);
            }
        }
        self.read = text.lines().count();
        if self.groups.is_empty() {
            return Vec::new();
        }
        let live = self.live();
        self.groups.retain(|g| live.iter().any(|(_, lg)| lg == g));
        live
    }
    /// After the agent has gone: TERM what its commands left running, KILL what remains a second later.
    fn stop(&mut self) -> usize {
        let left = self.poll();
        for g in &self.groups {
            unsafe { libc::kill(-*g, libc::SIGTERM) };
        }
        if !left.is_empty() {
            let end = Instant::now() + Duration::from_secs(1);
            while Instant::now() < end && !self.live().is_empty() {
                sleep(Duration::from_millis(100));
            }
            for (_, g) in self.live() {
                unsafe { libc::kill(-g, libc::SIGKILL) };
            }
        }
        left.len()
    }
}

impl Drop for Background {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.file);
        let _ = fs::remove_file(&self.script);
    }
}

fn stem_of(p: &Path) -> String {
    p.file_stem().unwrap_or_default().to_string_lossy().into_owned()
}

/// Where GGUF files are looked for: QN_MODELS_DIR (default ~/models) and the folder QN_MODEL is in.
fn model_dirs(s: &Settings) -> Vec<PathBuf> {
    let mut dirs = vec![s.get_nonempty("QN_MODELS_DIR").map(PathBuf::from).unwrap_or_else(|| home().join("models"))];
    if let Some(parent) = s.get_nonempty("QN_MODEL").and_then(|m| Path::new(&m).parent().map(Path::to_path_buf)) {
        dirs.push(parent);
    }
    dirs
}

/// Every .gguf under these folders (up to 5 levels down), without vision projector files, sorted.
fn find_ggufs(dirs: &[PathBuf]) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_lowercase();
            if p.is_dir() {
                if depth > 0 && !name.starts_with('.') {
                    walk(&p, depth - 1, out);
                }
            } else if name.ends_with(".gguf") && !name.starts_with("mmproj") {
                out.push(p);
            }
        }
    }
    let mut out = Vec::new();
    for d in dirs {
        walk(d, 5, &mut out);
    }
    out.sort();
    out.dedup();
    out
}

/// The one installed GGUF a name means: its whole file name (without .gguf) or a part of it, any case.
fn pick_gguf(name: &str, all: &[PathBuf]) -> Result<PathBuf, String> {
    let want = name.to_lowercase();
    let stems: Vec<String> = all.iter().map(|p| stem_of(p)).collect();
    if let Some(i) = stems.iter().position(|s| s.to_lowercase() == want) {
        return Ok(all[i].clone());
    }
    let hits: Vec<usize> = (0..all.len()).filter(|&i| stems[i].to_lowercase().contains(&want)).collect();
    match hits.as_slice() {
        [one] => Ok(all[*one].clone()),
        [] if all.is_empty() => Err(format!("no local model matches '{name}': no .gguf files found (set QN_MODELS_DIR, or give the path: -m /path/model.gguf)")),
        [] => Err(format!("no local model matches '{name}'. Installed: {} (see: qn models)", stems.join(", "))),
        many => Err(format!("'{name}' matches several local models: {}. Use more of the name.", many.iter().map(|&i| stems[i].as_str()).collect::<Vec<_>>().join(", "))),
    }
}

/// The setting a local-model flag stands for: `qn --ctx 8192` is `QN_CTX=8192 qn`.
fn setting_for(flag: &str) -> Option<&'static str> {
    match flag {
        "--ctx" => Some("QN_CTX"),
        "--think" => Some("QN_THINK"),
        "--spec" => Some("QN_SPEC"),
        "--idle" => Some("QN_IDLE"),
        _ => None,
    }
}

/// A flag's value must make sense before a 12 GB model is loaded with it.
fn check_flag(flag: &str, value: &str) -> Result<(), String> {
    let number = !value.is_empty() && value.chars().all(|c| c.is_ascii_digit());
    match flag {
        "--ctx" if !(number || value == "auto") => Err("--ctx needs a number of tokens or auto".into()),
        "--think" if !number => Err("--think needs a number of tokens".into()),
        "--idle" if !number => Err("--idle needs a number of seconds".into()),
        "--spec" if value.is_empty() => Err("--spec needs auto, none or llama.cpp --spec-type values".into()),
        _ => Ok(()),
    }
}

/// Speculative decoding for the local model. QN_SPEC picks it ("none" turns it off); by default
/// the model's own multi-token-prediction head (MTP) drafts when the GGUF has one, plus n-gram
/// drafting from the context, which makes edits several times faster (lines are copied, not written).
fn speculation(choice: Option<&str>, gguf: Option<&Path>) -> String {
    if let Some(c) = choice.filter(|c| *c != "auto") {
        return c.to_string();
    }
    if gguf.is_some_and(has_mtp_head) { "draft-mtp,ngram-mod".into() } else { "ngram-mod".into() }
}

/// True when the GGUF's tensor table (in its first 64 MB) names an MTP ("nextn") layer.
fn idle_seconds(choice: Option<&str>) -> Option<u64> {
    match choice.map(|c| c.trim().parse::<u64>()) {
        None | Some(Err(_)) => Some(300),
        Some(Ok(0)) => None,
        Some(Ok(n)) => Some(n),
    }
}

fn has_mtp_head(path: &Path) -> bool {
    let Ok(f) = fs::File::open(path) else { return false };
    let mut head = Vec::with_capacity(1 << 20);
    if f.take(64 << 20).read_to_end(&mut head).is_err() {
        return false;
    }
    head.windows(6).any(|w| w == b".nextn")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_idle_timeout() {
        assert_eq!(idle_seconds(None), Some(300));
        assert_eq!(idle_seconds(Some("120")), Some(120));
        assert_eq!(idle_seconds(Some("0")), None);
        assert_eq!(idle_seconds(Some("soon")), Some(300));
    }

    #[test]
    fn picks_a_model_by_name() {
        let all: Vec<PathBuf> = ["/m/Tiny-Coder-Q4.gguf", "/m/x/Big-Thinker-Q4.gguf", "/m/Tiny.gguf"].iter().map(PathBuf::from).collect();
        assert_eq!(pick_gguf("thinker", &all).unwrap(), all[1]);
        assert_eq!(pick_gguf("tiny", &all).unwrap(), all[2]); // the whole name wins over a part
        assert!(pick_gguf("q4", &all).unwrap_err().contains("several"));
        assert!(pick_gguf("nope", &all).unwrap_err().contains("Installed: Tiny-Coder-Q4"));
        assert!(pick_gguf("nope", &[]).unwrap_err().contains("no .gguf files found"));
    }

    #[test]
    fn finds_group_members() {
        let ps = "  10    10\n  11    10\n  12    12\n 13 99\nbad line\n";
        assert_eq!(members(ps, &[10, 99].into_iter().collect()), vec![(10, 10), (11, 10), (13, 99)]);
        assert!(members(ps, &Default::default()).is_empty());
    }

    #[test]
    fn checks_flags() {
        assert_eq!(setting_for("--ctx"), Some("QN_CTX"));
        assert_eq!(setting_for("--colour"), None);
        assert!(check_flag("--ctx", "8192").is_ok());
        assert!(check_flag("--ctx", "auto").is_ok());
        assert!(check_flag("--ctx", "big").is_err());
        assert!(check_flag("--think", "-1").is_err());
        assert!(check_flag("--idle", "0").is_ok());
        assert!(check_flag("--spec", "none").is_ok());
        assert!(check_flag("--spec", "").is_err());
    }

    #[test]
    fn picks_speculation() {
        assert_eq!(speculation(Some("none"), None), "none");
        assert_eq!(speculation(Some("auto"), None), "ngram-mod");
        assert_eq!(speculation(None, None), "ngram-mod");
    }

    #[test]
    fn reads_env_file() {
        let dir = env::temp_dir().join(format!("qn-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("env");
        fs::write(&f, "# c\nQN_MODEL=\"/m/a b.gguf\"   # path\nQN_CTX=auto # fit\nexport QN_THINK='512'\nBAD LINE\n").unwrap();
        let m = read_env_file(&f);
        assert_eq!(m["QN_MODEL"], "/m/a b.gguf");
        assert_eq!(m["QN_CTX"], "auto");
        assert_eq!(m["QN_THINK"], "512");
        assert_eq!(m.len(), 3);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_json_ints() {
        let props = r#"{"default_generation_settings":{"n_ctx": 32256,"x":1},"total_slots":1}"#;
        assert_eq!(json_int(props, "n_ctx"), Some(32256));
        assert_eq!(json_int(props, "missing"), None);
    }
}
