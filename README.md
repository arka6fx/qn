# qn

A coding agent harness for the terminal that works with any model. Run a GGUF model locally on llama.cpp (Metal), point it at a local server like Ollama or LM Studio, or use a cloud model (Anthropic, OpenAI, Google, OpenRouter, Groq, Mistral and the others [Pi](https://github.com/earendil-works/pi) supports). The harness stays the same whichever model you pick: permissions, slash commands, compaction, memory, MCP tools, subagents and a private web search. With a local model, the model runs on your machine and no keys are needed; the web search, browsing and scraping tools still go online when the agent uses them.

```bash
qn                                  # agent in the current folder, on your default model
qn "explain src/app.ts"             # one task, then exit (read-only)
qn -y "fix the failing test"        # one task, auto-approving edits and commands
qn -m local                         # your GGUF on llama.cpp (started and stopped by qn)
qn --fast "rename foo to bar"       # local model, short thinking: replies start sooner
qn --ctx 16384 --think 512          # local settings for this run (also --spec, --idle)
qn -m anthropic/claude-sonnet-5-5   # a cloud model
qn -m ollama/qwen3-coder            # a model on a local server you added
qn models                           # what you can use right now
qn login anthropic                  # sign in or save a key (stored by Pi, never in this repo)
qn qwen                             # the local model in Qwen Code instead of Pi
qn chat                             # plain chat with the local model, no tools
```

## Status

qn is a personal project at version 0.6.0, used and measured on one machine (a 24 GB M5 Pro). The agent loop is [Pi](https://github.com/earendil-works/pi) and local inference is [llama.cpp](https://github.com/ggml-org/llama.cpp). This repo adds about 2,000 lines of Rust, TypeScript and Python around them (launcher, search server, git-history search, permissions, undo, the Reflexion loop, the UI), plus prompts, config, an installer and a small bench. It is built with AI coding agents; the commits carry their co-author trailers.

**Measured** (details under [Local numbers](#local-numbers-on-a-24-gb-m5-pro))
- Speculative decoding: editing went from 15 to 92 tokens/s, writing from 16 to 23-24.
- Two small bench tasks, three runs each: 6 of 6 passed.
- Three harder bench tasks, three runs each: 7 of 9 passed. One task timed out twice.
- One real bug fix in a large TypeScript monorepo took 19 minutes, down from 45. A single run, not a benchmark.

**Checked, not measured**
- The browser, scraping, file, code-graph and token-saving tools ran through the local model.
- The banner, spinner, collapsed thinking and permission prompt were checked in a virtual terminal.
- `scripts/check.sh` runs unit tests for the three Rust programs, clippy, syntax checks and a secret-pattern scan.
- Tests with stand-ins, no model, cover both launchers (startup, shutdown, errors), the permission rules, `/undo` and `/green`.
- End to end: the launcher, Pi and the add-ons run one-shot, approved, refused and blocked tool calls against a scripted stand-in for the model.
- CI runs the installer on a fresh Apple Silicon machine, then `qn doctor` and the end-to-end tests.

**Not tested yet**
- Unloading the idle model was tried once (below). Not tried: a tool call or permission prompt left open past the limit, and `QN_IDLE=0` with the real model.
- Cloud models have not been run.
- The local-model, token-saving, read-window, git-history and UI add-ons have no automated tests.
- `/green` and `/undo` have not been tried in a live chat with a real model.
- The website skill ran to the end once with the local 27B model and `--fast` (25 Dec 2026): a one-page site written, checked in the headless browser at 390 and 1280 wide, one console error found and fixed, and its server stopped, in 13 minutes at 16.8 tokens/s. An earlier try was cut off at 14 minutes before the checks finished. One brief, one model: not a measure of how often it works.
- Picking a model with `-m local/<name>` is tested with a stand-in server; only one GGUF is installed here, so a second real model has not been run.
- A demo has not been recorded.
- Nothing measures whether Reflexion or git-history search makes the agent succeed more often.

## Choosing a model

| Kind | Set up | Use |
| --- | --- | --- |
| Local GGUF | `QN_MODEL=/path/model.gguf` in `~/.config/qn/env` | `qn -m local` (default when set) |
| Any other GGUF you have | put it under `~/models` (or set `QN_MODELS_DIR`) | `qn -m local/<part of its name>`, or `qn -m /path/model.gguf`; `qn models` lists them |
| Cloud API | `qn login <provider>`, or the provider's usual key variable (e.g. `ANTHROPIC_API_KEY`) | `qn -m <provider>/<model>` |
| Ollama, LM Studio, llama.cpp router | nothing: found automatically when running on their usual port | `qn -m ollama/<model>`, `lmstudio/...`, `llama/...` |
| Any other OpenAI-compatible server (vLLM, SGLang, a proxy) | add it under `providers` in `~/.pi/agent/models.json` | `qn -m <name>/<model>` |

Set `QN_DEFAULT_MODEL` in `~/.config/qn/env` to change the default. `QN_CTX=auto` sizes the local context to free memory, keeping `QN_FREE_GB` (default 6) free for everything else. Flags set the same local settings for one run and win over the file: `--ctx`, `--think`, `--spec`, `--idle`, and `--fast` for a 256-token thinking budget. `qn doctor` checks the whole setup and lists the providers you can use. Inside a session, `/model` switches models and `/login` adds a provider. The llama.cpp server and SearXNG start only when they are needed and stop when `qn` exits.

Example entry for a server on another port or machine, in `~/.pi/agent/models.json`:

```json
{
  "providers": {
    "ollama": {
      "baseUrl": "http://127.0.0.1:11434/v1",
      "api": "openai-completions",
      "apiKey": "ollama",
      "models": [{ "id": "qwen3-coder", "contextWindow": 65536, "maxTokens": 8192 }]
    }
  }
}
```

## What you get

| Area | How |
| --- | --- |
| Models | Any GGUF on llama.cpp (all layers on the GPU, flash attention, 8-bit KV cache, 64k or auto-fitted context, capped thinking so small models don't loop), Ollama, LM Studio and other OpenAI-compatible servers, or any cloud provider Pi supports, by API key or account sign-in |
| Agent loop | Pi: read, write, edit, bash, grep, find, ls; streaming; steering mid-reply; sessions as a tree (`/tree`, `/fork`, `/clone`, `/resume`) |
| Stuck models | The same tool call twice in a row is not run again, and a third time ends the reply (`QN_REPEAT_GUARD=0` turns this off) |
| Big outputs | With `QN_TRIM=1`, near a full context the largest tool outputs are shortened first and the model's own steps are kept. Off by default: not yet measured |
| Failed commands | With `QN_DIAGNOSE=1`, a short separate check says why a command failed and the agent retries once. Off by default: not yet measured |
| Stuck commands | A command of the agent's that set no time limit is stopped after 5 minutes (`QN_CMD_TIMEOUT`, `0` for no limit), and the agent is told why. In one bench run a test command sat in an infinite loop for 21 minutes without it |
| Undo | Every file the agent edits or writes is checkpointed per prompt; `/undo` puts the last prompt's files back, `/checkpoints` lists them |
| Context management | Automatic compaction before the window fills, `/compact [focus]` on demand, recent turns kept verbatim |
| Memory | `AGENTS.md` and `CLAUDE.md` from the project and its parents, plus a global `~/.pi/agent/AGENTS.md` |
| Permissions | Claude Code-style gate: reads run freely; edits, commands and browser actions ask (yes / always this session / no); a deny list blocks secrets files, `sudo`, force pushes and wiping folders. It guards against mistakes and is not a sandbox; `/mode ask\|edits\|yolo`; a decision log without contents |
| Slash commands | Pi's built-ins plus `/init`, `/plan`, `/review`, `/security-review`, `/commit`, `/test`, `/fix`, `/explain`, `/pr`, `/website`, `/undo`, `/checkpoints`, `/mode`, `/tokens`, `/todos`, `/websearch`, `/mcp` and the subagent commands (about 50) |
| Looks like | A QN banner, a pulsing star while it works with rotating words (Galloping, Beep-booping…), a timer and the tool it is running; thinking collapsed into one "∴ Thinking" line, opened with ctrl+t; tool output opened with ctrl+o |
| Reflexion | `/green <test command>`: run the tests; on failure the agent writes a reflection on why, fixes, and qn reruns them (up to 4 attempts), each attempt seeing the earlier reflections. When they pass, a one-line lesson is kept for that folder and shown to the agent in later sessions (`/lessons`). After Shinn et al., *Reflexion*, NeurIPS 2023 |
| Git history | A `git_history` tool: BM25 search over past commits (messages and touched files) so the agent follows how the repository already solved similar problems. Rust, no keys. Idea from Noah Shinn's gcl and gitm |
| Reliability bench | `python3 bench/run.py -k 3 bench/tasks/*.json`: each task runs k times in a fresh folder with a hidden check; reports pass^k (passes every time), the tau-bench measure |
| Planning | A live todo list the model keeps ([rpiv-todo](https://github.com/juicesharp/rpiv-mono)) and structured multiple-choice questions when it needs your decision ([rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono)) |
| Subagents | [pi-subagents](https://github.com/nicobailon/pi-subagents): delegate to focused child agents, in the foreground or background |
| Web search and reading | [pi-web-access](https://github.com/nicobailon/pi-web-access): search through a local [SearXNG](https://github.com/searxng/searxng) first (started and stopped with `qn`), then keyless fallbacks; read pages, PDFs and GitHub repos. Retrieval-only, no pop-up windows |
| Browser use | [Playwright MCP](https://github.com/microsoft/playwright-mcp): open pages, click, type, fill forms, screenshots, through accessibility snapshots. Your Chrome, headless, in a temporary profile: no windows, none of your sign-ins |
| Web debugging | [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp): console, network, performance traces, Lighthouse audits. Headless, usage statistics and CrUX off |
| Scraping | [Crawl4AI](https://github.com/unclecode/crawl4ai) through a small MCP server in `mcp/scrape_mcp.py`: any page as clean Markdown after JavaScript runs, and site crawls. No keys. [Firecrawl](https://github.com/firecrawl/firecrawl-mcp-server) is included but off: turn it on with a self-hosted `FIRECRAWL_API_URL` or a key |
| Files | [MarkItDown](https://github.com/microsoft/markitdown): PDF, Word, Excel, PowerPoint, HTML, CSV, JSON and ZIP to Markdown |
| Code graph | [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp): indexes a repo in about a second, then answers "where is X, who calls it, what breaks" without reading whole files. BoostGraph works too if you have it |
| Fewer tokens | [RTK](https://github.com/rtk-ai/rtk) rewrites the agent's shell commands (git, ls, test runners, builds) to compact forms, often 60-90% less output; `/tokens` shows the savings. MCP tools are loaded only when the model searches for them, so 70+ tools cost almost nothing until used |
| Computer use (optional) | [Peekaboo](https://github.com/openclaw/Peekaboo): screenshots, app and window control, clicks and typing on macOS. `QN_EXTRAS=computer ./install.sh`, then turn on `computer` with `/mcp`. Off by default because it moves your mouse and keyboard |
| Code checks (optional) | `QN_EXTRAS=lens ./install.sh` adds [pi-lens](https://github.com/apmantza/pi-lens): language servers, linters and type checks after each edit. Off by default because it installs those tools on first use |
| Websites | A website skill and `/website <brief>`: picks the smallest stack (plain HTML, or Vite and React for an app), writes it, runs it on 127.0.0.1, checks it in the headless browser at phone and desktop widths, and stops the server. |
| Skills | A video-editing skill (ffmpeg, ffprobe, yt-dlp): shot detection, cuts, speed ramps, zooms, captions, grades, beat-synced reels |
| Setup check | `qn doctor`: Node, Pi, llama.cpp, model fit for your RAM, search, local servers found, providers signed in |

## Install

Needs macOS on Apple Silicon, Homebrew, Node 22+ and Python 3.11-3.13. Rust (from [rustup](https://rustup.rs)) is optional: with it the installer builds the Rust launcher and search server, without it the zsh one is used. For local models, a GGUF that fits in memory (file size plus about 3 GB, under two thirds of your RAM). For cloud models, an account with the provider.

```bash
git clone https://github.com/arka6fx/qn.git && cd qn
QN_MODEL=/path/to/model.gguf ./install.sh
qn
```

The installer pins versions (Pi, Qwen Code, every MCP server, a SearXNG commit), verifies release checksums, installs npm packages without install scripts, backs up any config it replaces, and links `~/.local/bin/qn` to this repo. Settings live in `~/.config/qn/env`.

## When something goes wrong

`qn doctor` checks the setup and names what to fix.

| You see | Do this |
| --- | --- |
| `port 8791 is already in use` | Another program, or a model server left from an earlier run, has the port: `lsof -i :8791` |
| `a local model is already running in another tab` | Close that chat first; two copies rarely fit in memory |
| `the model server failed to start` | Read `~/.local/state/qn/server.log`. Out of memory: use a smaller quant or `QN_CTX=auto` |
| `not a GGUF file (or still downloading)` | Check `QN_MODEL` in `~/.config/qn/env` and that the download finished |
| A one-shot `qn "task"` prints `Loading model...` and then nothing | Its input is an open pipe that never closes (a script, another program), and the agent is waiting to read it. Run it with `< /dev/null` |
| `needs approval and there is no one to ask` | A one-shot `qn "task"` cannot prompt you. Use the interactive chat, or `qn -y` for a task you trust |
| Web search does not work | Re-run `./install.sh`, then read `~/.local/state/qn/searxng.log` |
| `SearXNG needs Python 3.11-3.13` | `brew install python@3.12`, then re-run `./install.sh` |

## Updating and removing

To update, `git pull` in the repo and run `./install.sh` again. It keeps your `models.json` and `~/.config/qn/env`, and saves a `.bak` of other Pi and Qwen Code files it replaces.

To remove qn, delete `~/.local/bin/qn`, then the folders `~/.local/share/qn`, `~/.local/state/qn` and `~/.config/qn`, then the cloned repo. qn's settings and add-ons are in `~/.pi/agent` and `~/.qwen`, which other Pi or Qwen Code installs also use: remove only the files listed under `config/` in this repo, or restore their `.bak` copies. Homebrew packages (`llama.cpp`, `ffmpeg`, `yt-dlp`, `rtk`) stay until you `brew uninstall` them.

A plan for recording a short demo is in [docs/demo.md](docs/demo.md).

## Local numbers on a 24 GB M5 Pro

With a 27B Qwen model at 3-bit (12 GB file), about 15 GB in use at 64k context:

| | Before | With speculative decoding |
| --- | --- | --- |
| Writing new code | 16 tokens/s | 23-24 tokens/s |
| Editing code (copying unchanged lines) | 15 tokens/s | 92 tokens/s |
| Reading prompts | about 210 tokens/s | same |

Speculative decoding is on by default (`QN_SPEC=auto`): when the GGUF has a multi-token-prediction head (`nextn` tensors), llama.cpp uses it to draft 3 tokens a step (71-100% accepted), and n-gram drafting copies text already in the context. No second model is downloaded.

The local model is unloaded after 5 quiet minutes (`QN_IDLE=300`; `0` keeps it loaded), so a chat left open doesn't hold ~12 GB of memory. The next message loads it again. This uses llama.cpp's sleep mode. One live try with the 27B model and a 40-second limit (25 Dec 2026): the server's resident memory went from 4.2 GB after a reply to 67 MB while asleep, the next message got its first output after 37 seconds (the model reloads and reads the conversation again), and the chat still remembered what came before. The model server, web search and everything else qn starts are stopped when qn exits. So is what the agent's own commands left running, such as a dev server (`QN_KEEP_BG=1` keeps those): qn notes the process group of each command the agent runs and stops only those groups. This needs the Rust launcher; a process that moves itself to a new group or session is not found.

Reading is the slow part on a laptop, so qn keeps prompts small: the conversation stays cached between steps (only new text is read), a local model reads files 400 lines at a time (`QN_READ_LINES`), and the agent is told to search before reading. A real bug fix in a large TypeScript monorepo (find the code, change it, write a test, run it) went from 45 minutes to 19.

Reliability (`python3 bench/run.py -k 3 bench/tasks/*.json`, local 27B model, 22 Dec 2026):

| Task | Passes | pass^3 | Time per run |
| --- | --- | --- | --- |
| money-rounding: a float rounding bug, fix it like the existing code does | 3/3 | yes | 1.6-2.1 min |
| shop-pagination: an off-by-one and a page count bug across three files | 3/3 | yes | 1.7-2.7 min |

The three harder tasks (`-k 3 --timeout 1500`, local 27B model, qn 0.6.0 at commit ccb7604, 26 Dec 2026, 98 minutes in all):

| Task | Passes | pass^3 | Time per run |
| --- | --- | --- | --- |
| minitpl-nested-loops | 1/3 | no | 10.1 min; two runs timed out at 25 min |
| notes-api-rate-limit | 3/3 | yes | 5.6-12.6 min |
| billing-stale-price | 3/3 | yes | 3.8-4.7 min |

Seven of nine runs passed; two of three tasks passed every time. Both failures were the same task running out of time, after 22 and 28 tool calls. The bench kept nothing from a failed run then, so why those runs stalled is not known. It now keeps a failed run's folder, transcript and a timing log of each step in `~/.local/state/qn/bench/`.

Three more single runs of minitpl-nested-loops on 26 Dec, with that log, to see where the time goes (the Mac was busy with other work, load 6 to 13):

| Settings | Result | What the log shows |
| --- | --- | --- |
| Default (2,048 thinking tokens) | Passed in 24.6 min | No tool call took a second. The model wrote 20,416 tokens at about 15 a second; about 78% of that was thinking |
| `--fast` (256 thinking tokens) | Timed out at 25 min | Its own edit made the parser loop forever; the test command then ran for 21 minutes. This is what the command time limit now stops |
| `--fast`, with the time limit | Failed in 17.7 min | Nothing hung. It fixed the parser, missed the second bug, and said it was done |

One run each, so these are readings, not rates: at the default budget this task needs about 23 minutes of writing, right at the 25-minute limit, and with less thinking it is quicker but wrong.

Then three runs at default settings with the time limit (commit 5cf6e12, load about 3): **2 of 3 passed**, in 16.2 and 15.4 minutes. The third had the right files when the 25 minutes ran out but had not finished, which counts as a failure. No command hung. With less else running on the Mac the model wrote at about 14 tokens a second, and those runs needed 13,000 to 21,000 tokens. Five tasks with three runs each is still a small sample.

## What it's written in

| Part | Language | Why |
| --- | --- | --- |
| Launcher (`launcher/`) | Rust, one small dependency (`libc`) | Starts and supervises the model server and search in their own process groups, handles Ctrl-C and closed terminals, and always cleans up. A 400 KB binary that starts instantly |
| Agent add-ons (`config/pi/extensions/`) | TypeScript | Pi loads TypeScript extensions directly: permissions, checkpoints and `/undo`, local model discovery, RTK token saving, smaller reads, the QN look, Reflexion, git history |
| Commands and skills (`config/pi/prompts/`, `skills/`) | Markdown | Slash commands and skills are prompt files, easy to read and change |
| Git-history search (`history/`) | Rust, no dependencies | BM25 ranking over `git log` in one pass; 4,700 commits in under 4 seconds |
| Web search server (`search-mcp/`) | Rust, one dependency (`serde_json`) | MCP over stdio for Qwen Code: about 400 KB, starts instantly, no Python needed |
| Scraping server (`mcp/`) | Python | Wraps Crawl4AI, which is a Python library; `mcp/websearch_mcp.py` is the search fallback without Rust |
| Bundled tools | Rust (RTK), C (code graph), TypeScript (browser, DevTools), Python (Crawl4AI, MarkItDown, SearXNG) | Each tool in the language its best open-source version is written in, each in its own process |
| Fallback launcher (`bin/qn`) | zsh | For machines without Rust. Same behaviour, except that it does not stop what the agent's commands leave running |

## How it fits together

```
qn (Rust) ─┬─► llama-server  local GGUF only; 127.0.0.1:8791, own process group, stopped on exit
           ├─► SearXNG       127.0.0.1:8792, own process group, stopped on exit
           └─► Pi ─┬─ model       local, Ollama / LM Studio (found), or any cloud provider
                   ├─ mcp.json    browser, DevTools, scrape, files, code graph, Context7
                   ├─ extensions  permissions, checkpoints, local models, RTK
                   ├─ packages    subagents, web access, todo, questions
                   ├─ prompts/    slash commands
                   └─ skills/     video editing
```

## Credits

Built on [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT), [Pi](https://github.com/earendil-works/pi) (MIT), [pi-subagents](https://github.com/nicobailon/pi-subagents), [pi-web-access](https://github.com/nicobailon/pi-web-access), [rpiv-mono](https://github.com/juicesharp/rpiv-mono) the optional [pi-lens](https://github.com/apmantza/pi-lens), [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp), [MarkItDown](https://github.com/microsoft/markitdown), [Firecrawl MCP](https://github.com/firecrawl/firecrawl-mcp-server) and [Peekaboo](https://github.com/openclaw/Peekaboo) (all MIT), [Playwright MCP](https://github.com/microsoft/playwright-mcp), [Crawl4AI](https://github.com/unclecode/crawl4ai) and [RTK](https://github.com/rtk-ai/rtk) (Apache-2.0), [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) (BSD-3-Clause), [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0, installed from source, not bundled) and [Context7](https://github.com/upstash/context7) (MIT). This repo holds only configuration, glue scripts and prompts, under the MIT licence.
