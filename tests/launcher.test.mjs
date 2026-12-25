// The launcher, both the Rust one and the zsh fallback, with stand-ins for llama-server and the agent.
// Nothing here loads a model. Tests use the real ports 8791 and 8792, so they run one at a time.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn, spawnSync, execSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from "node:fs"
import { createServer, connect } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const launchers = [["zsh", join(root, "bin/qn")]]
if (existsSync(join(root, "target/release/qn"))) launchers.push(["rust", join(root, "target/release/qn")])

let busyModel = true
try { execSync("pgrep -qf 'llama-(cli|server) .*-m '") } catch { busyModel = false }
const skipLocal = busyModel && "a real local model is running on this machine"

const put = (path, body) => { writeFileSync(path, body); chmodSync(path, 0o755) }

/** A throwaway HOME with a fake agent, fake llama.cpp and a tiny GGUF. */
function world({ server = "ok", config = "", pi } = {}) {
  const home = mkdtempSync(join(tmpdir(), "qn-launch-"))
  const bin = join(home, "bin"), piDir = join(home, ".local/share/qn/pi/node_modules/.bin")
  for (const d of [bin, piDir, join(home, ".config/qn")]) mkdirSync(d, { recursive: true })
  const model = join(home, "m.gguf")
  writeFileSync(model, "GGUF....")
  writeFileSync(join(home, ".config/qn/env"), `QN_MODEL="${model}"\n${config}`)
  put(join(bin, "node"), "#!/bin/sh\nexit 0\n")
  put(join(bin, "llama-cli"), "#!/bin/sh\nexit 0\n")
  put(join(bin, "llama-server"), server === "fails" ? "#!/bin/sh\necho 'out of memory' >&2\nexit 1\n" : `#!/usr/bin/env python3
import http.server, os, sys
open(${JSON.stringify(join(home, "server.pid"))}, "w").write(str(os.getpid()))
open(${JSON.stringify(join(home, "server.args"))}, "w").write("\\n".join(sys.argv[1:]))
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        s.send_response(200); s.end_headers(); s.wfile.write(b'{"n_ctx": 4096}')
    def log_message(*a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), H).serve_forever()
`)
  put(join(piDir, "pi"), pi ?? `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/pi.args"\nenv > "$HOME/pi.env"\nexit 7\n`)
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` }
  return { home, env, read: (f) => readFileSync(join(home, f), "utf8") }
}

const run = (qn, w, args) => spawnSync(qn, args, { env: w.env, cwd: w.home, encoding: "utf8", timeout: 30000, killSignal: "SIGKILL" })
const listening = (port) => new Promise((done) => {
  const s = connect(port, "127.0.0.1", () => (s.destroy(), done(true)))
  s.on("error", () => done(false))
})
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (ok) => { for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 100)); return ok() }

for (const [name, qn] of launchers) {
  test(`${name}: -m without a model is an error`, () => {
    const r = run(qn, world(), ["-m"])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /-m needs a model/)
  })

  test(`${name}: a file that is not a GGUF is refused`, () => {
    const w = world()
    writeFileSync(join(w.home, "m.gguf"), "nope")
    const r = run(qn, w, ["hi"])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /not a GGUF file/)
  })

  test(`${name}: doctor exits 1 when something needs fixing`, () => {
    const r = run(qn, world(), ["doctor"]) // no SearXNG in this HOME
    assert.equal(r.status, 1)
    assert.match(r.stdout, /web search missing/)
  })

  test(`${name}: a one-shot task gets the local model, config settings and nothing left running`, { skip: skipLocal, timeout: 40000 }, async () => {
    const w = world({ config: "QN_REASONING=0\nQN_READ_LINES=100\n" })
    const r = run(qn, w, ["fix", "it"])
    assert.equal(r.status, 7, r.stderr)
    assert.equal(w.read("pi.args"), "--model\nlocal/local\n-p\nfix it\n")
    for (const line of ["QN_LOCAL_URL=http://127.0.0.1:8791/v1", "QN_CTX=4096", "QN_REASONING=0", "QN_READ_LINES=100"])
      assert.ok(w.read("pi.env").split("\n").includes(line), line)
    assert.ok(await until(() => !alive(Number(w.read("server.pid")))), "llama-server still running")
  })

  test(`${name}: flags set the local model's context, thinking, drafting and idle time`, { skip: skipLocal, timeout: 40000 }, () => {
    const w = world({ config: "QN_CTX=65536\nQN_THINK=2048\n" })
    const r = run(qn, w, ["--ctx", "8192", "--think=512", "--spec", "none", "--idle", "0", "hi", "there"])
    assert.equal(r.status, 7, r.stderr)
    const args = w.read("server.args").split("\n")
    const after = (flag) => args[args.indexOf(flag) + 1]
    assert.equal(after("-c"), "8192")
    assert.equal(after("--reasoning-budget"), "512")
    assert.ok(!args.includes("--spec-type") && !args.includes("--sleep-idle-seconds"), args.join(" "))
    assert.equal(w.read("pi.args"), "--model\nlocal/local\n-p\nhi there\n")
  })

  test(`${name}: --fast shortens thinking unless --think is given`, { skip: skipLocal, timeout: 40000 }, () => {
    const budget = (args) => {
      const w = world({ config: "QN_THINK=2048\n" })
      assert.equal(run(qn, w, [...args, "hi"]).status, 7)
      const a = w.read("server.args").split("\n")
      return a[a.indexOf("--reasoning-budget") + 1]
    }
    assert.equal(budget(["--fast"]), "256")
    assert.equal(budget(["--fast", "--think", "900"]), "900")
    assert.equal(budget([]), "2048")
  })

  test(`${name}: a flag with a bad or missing value is refused before anything starts`, () => {
    for (const [args, message] of [[["--ctx", "big", "hi"], /--ctx needs a number of tokens or auto/], [["--think=lots"], /--think needs a number/], [["--idle"], /--idle needs a value/]]) {
      const w = world()
      const r = run(qn, w, args)
      assert.equal(r.status, 1)
      assert.match(r.stderr, message)
      assert.ok(!existsSync(join(w.home, "server.pid")))
    }
  })

  test(`${name}: any installed GGUF runs by part of its name or by its path`, { skip: skipLocal, timeout: 40000 }, () => {
    const models = (w) => {
      mkdirSync(join(w.home, "models/coder"), { recursive: true })
      for (const f of ["coder/Tiny-Coder-Q4.gguf", "Big-Thinker-Q4.gguf", "mmproj-Big.gguf"]) writeFileSync(join(w.home, "models", f), "GGUF....")
      return w
    }
    const served = (args) => {
      const w = models(world())
      const r = run(qn, w, [...args, "hi"])
      assert.equal(r.status, 7, r.stderr)
      assert.equal(w.read("pi.args"), "--model\nlocal/local\n-p\nhi\n")
      const a = w.read("server.args").split("\n")
      return a[a.indexOf("-m") + 1].replace(w.home, "")
    }
    assert.match(served(["-m", "local/tiny"]), /\/models\/coder\/Tiny-Coder-Q4\.gguf$/)
    assert.match(served(["-m", "local/BIG-thinker-q4"]), /\/models\/Big-Thinker-Q4\.gguf$/)
    assert.match(served(["-m", "local"]), /\/m\.gguf$/)
    const w = models(world())
    assert.match(served(["-m", join(w.home, "models/Big-Thinker-Q4.gguf")]), /Big-Thinker-Q4\.gguf$/)
    for (const [pick, message] of [["local/q4", /matches several local models: .*Big-Thinker-Q4.*Tiny-Coder-Q4|matches several local models: .*Tiny-Coder-Q4.*Big-Thinker-Q4/], ["local/nope", /no local model matches 'nope'\. Installed: /]]) {
      const r = run(qn, models(world()), ["-m", pick, "hi"])
      assert.equal(r.status, 1)
      assert.match(r.stderr, message)
    }
    const listed = run(qn, models(world()), ["models"]).stdout
    assert.match(listed, /local\/Tiny-Coder-Q4 /)
    assert.match(listed, /local\/Big-Thinker-Q4 /)
    assert.doesNotMatch(listed, /mmproj/)
  })

  test(`${name}: a model server that fails to start says why`, { skip: skipLocal, timeout: 40000 }, () => {
    const w = world({ server: "fails" })
    const r = run(qn, w, ["hi"])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /out of memory[\s\S]*failed to start/)
    assert.ok(!existsSync(join(w.home, "pi.args")))
  })

  test(`${name}: an agent that cannot start does not leave the model server running`, { skip: skipLocal, timeout: 40000 }, async () => {
    const w = world({ pi: "#!/nonexistent\n" })
    const r = run(qn, w, ["hi"])
    assert.notEqual(r.status, 0)
    if (existsSync(join(w.home, "server.pid")))
      assert.ok(await until(() => !alive(Number(w.read("server.pid")))), "llama-server still running")
    assert.ok(await until(async () => !(await listening(8791))))
  })

  test(`${name}: a busy model port is refused`, { skip: skipLocal, timeout: 40000 }, async () => {
    const other = createServer().listen(8791, "127.0.0.1")
    await new Promise((r) => other.once("listening", r))
    try {
      const w = world()
      const child = spawn(qn, ["hi"], { env: w.env, cwd: w.home, timeout: 15000, killSignal: "SIGKILL" })
      let err = ""
      child.stderr.on("data", (d) => (err += d))
      const code = await new Promise((r) => child.on("close", r))
      assert.equal(code, 1, err)
      assert.match(err, /port 8791 is already in use/)
      assert.ok(!existsSync(join(w.home, "pi.args")))
    } finally {
      other.close()
    }
  })

  // Only the Rust launcher does this; the zsh fallback stops its own services only.
  // The stand-in agent runs a command the way Pi does: bash -c in a new process group, no stdin, piped output.
  // (bash skips BASH_ENV when its stdin is a socket and SHLVL is unset, which is how node would spawn it here.)
  const agentRuns = (command) => `#!/usr/bin/env python3
import os, subprocess, sys, time
subprocess.run(["/bin/bash", "-c", ${JSON.stringify(command)}], preexec_fn=os.setpgrp, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
time.sleep(float(os.environ.get("AGENT_SLEEP", "1.5")))
sys.exit(7)
`
  const serve = (port) => `python3 -m http.server ${port} --bind 127.0.0.1 >/dev/null 2>&1 & echo $! > "$HOME/bg.pid"`
  const rustOnly = name !== "rust" ? "rust launcher only" : skipLocal

  test(`${name}: a server the agent started is stopped when qn exits, and nothing else is`, { skip: rustOnly, timeout: 40000 }, async () => {
    const other = spawn("python3", ["-m", "http.server", "8795", "--bind", "127.0.0.1"], { stdio: "ignore", detached: true })
    try {
      assert.ok(await until(() => listening(8795)), "the unrelated server did not start")
      const w = world({ pi: agentRuns(serve(8794)) })
      const r = run(qn, w, ["hi"])
      assert.equal(r.status, 7, r.stderr)
      assert.match(r.stderr, /stopped 1 background process the agent left running/)
      assert.ok(await until(async () => !(await listening(8794))), "port 8794 is still in use")
      assert.ok(!alive(Number(w.read("bg.pid"))), "the agent's server is still running")
      assert.ok(await listening(8795), "a server qn did not start was stopped")
    } finally {
      try { process.kill(-other.pid, "SIGKILL") } catch {}
    }
  })

  test(`${name}: a server the agent started is stopped when qn is killed`, { skip: rustOnly, timeout: 40000 }, async () => {
    const w = world({ pi: agentRuns(serve(8794)) })
    const child = spawn(qn, ["hi"], { env: { ...w.env, AGENT_SLEEP: "30" }, cwd: w.home, stdio: "ignore", timeout: 25000, killSignal: "SIGKILL" })
    assert.ok(await until(() => listening(8794)), "the agent's server did not start")
    child.kill("SIGTERM")
    await new Promise((r) => child.on("exit", r))
    assert.ok(await until(async () => !(await listening(8794))), "port 8794 is still in use")
  })

  test(`${name}: QN_KEEP_BG=1 leaves the agent's server running`, { skip: rustOnly, timeout: 40000 }, async () => {
    const w = world({ pi: agentRuns(serve(8794)), config: "QN_KEEP_BG=1\n" })
    assert.equal(run(qn, w, ["hi"]).status, 7)
    try { assert.ok(await until(() => listening(8794)), "QN_KEEP_BG=1 should leave it running") } finally { try { process.kill(Number(w.read("bg.pid")), "SIGKILL") } catch {} }
    assert.ok(await until(async () => !(await listening(8794))))
  })

  test(`${name}: kill stops the agent and the model server`, { skip: skipLocal, timeout: 40000 }, async () => {
    const w = world({ pi: `#!/bin/sh\ntouch "$HOME/started"\nsleep 20 & wait $!\n` })
    const child = spawn(qn, [], { env: w.env, cwd: w.home, stdio: "ignore", timeout: 25000, killSignal: "SIGKILL" })
    assert.ok(await until(() => existsSync(join(w.home, "started"))))
    child.kill("SIGTERM")
    await new Promise((r) => child.on("exit", r))
    assert.ok(await until(() => !alive(Number(w.read("server.pid")))), "llama-server still running")
  })
}
