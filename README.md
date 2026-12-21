# qn

A coding agent harness for the terminal that works with any model. Run a GGUF model locally on llama.cpp (Metal), point it at a local server like Ollama or LM Studio, or use a cloud model (Anthropic, OpenAI, Google, OpenRouter, Groq, Mistral and the others [Pi](https://github.com/earendil-works/pi) supports). The harness stays the same whichever model you pick: permissions, slash commands, compaction, memory, MCP tools, subagents and a private web search. With a local model, nothing leaves your machine and no keys are needed.

```bash
qn                                  # agent in the current folder, on your default model
qn "explain src/app.ts"             # one task, then exit (read-only)
qn -y "fix the failing test"        # one task, auto-approving edits and commands
qn -m local                         # your GGUF on llama.cpp (started and stopped by qn)
qn -m anthropic/claude-sonnet-5-5   # a cloud model
qn -m ollama/qwen3-coder            # a model on a local server you added
qn models                           # what you can use right now
qn login anthropic                  # sign in or save a key (stored by Pi, never in this repo)
qn qwen                             # the local model in Qwen Code instead of Pi
qn chat                             # plain chat with the local model, no tools
```

## Choosing a model

| Kind | Set up | Use |
| --- | --- | --- |
| Local GGUF | `QN_MODEL=/path/model.gguf` in `~/.config/qn/env` | `qn -m local` (default when set) |
| Cloud API | `qn login <provider>`, or the provider's usual key variable (e.g. `ANTHROPIC_API_KEY`) | `qn -m <provider>/<model>` |
| Ollama, LM Studio, llama.cpp router | nothing: found automatically when running on their usual port | `qn -m ollama/<model>`, `lmstudio/...`, `llama/...` |
| Any other OpenAI-compatible server (vLLM, SGLang, a proxy) | add it under `providers` in `~/.pi/agent/models.json` | `qn -m <name>/<model>` |

Set `QN_DEFAULT_MODEL` in `~/.config/qn/env` to change the default. `QN_CTX=auto` sizes the local context to free memory, keeping `QN_FREE_GB` (default 6) free for everything else. `qn doctor` checks the whole setup and lists the providers you can use. Inside a session, `/model` switches models and `/login` adds a provider. The llama.cpp server and SearXNG start only when they are needed and stop when `qn` exits.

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
| Undo | Every file the agent edits or writes is checkpointed per prompt; `/undo` puts the last prompt's files back, `/checkpoints` lists them |
| Context management | Automatic compaction before the window fills, `/compact [focus]` on demand, recent turns kept verbatim |
| Memory | `AGENTS.md` and `CLAUDE.md` from the project and its parents, plus a global `~/.pi/agent/AGENTS.md` |
| Permissions | Claude Code-style gate: reads run freely; edits and commands ask (yes / always this session / no); a deny list blocks secrets files, `sudo`, force pushes and wiping folders; `/mode ask\|edits\|yolo`; a decision log without contents |
| Slash commands | Pi's built-ins plus `/init`, `/plan`, `/review`, `/security-review`, `/commit`, `/test`, `/fix`, `/explain`, `/pr`, `/undo`, `/checkpoints`, `/mode` |
| Planning | A live todo list the model keeps ([rpiv-todo](https://github.com/juicesharp/rpiv-mono)) and structured multiple-choice questions when it needs your decision ([rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono)) |
| Subagents | [pi-subagents](https://github.com/nicobailon/pi-subagents): delegate to focused child agents, in the foreground or background |
| Web | [pi-web-access](https://github.com/nicobailon/pi-web-access): search through a local [SearXNG](https://github.com/searxng/searxng) first (started and stopped with `qn`), then keyless fallbacks; read pages, PDFs and GitHub repos. Set to retrieval-only, with no pop-up windows |
| Docs lookup | [Context7](https://github.com/upstash/context7) MCP for current library docs |
| MCP | Any MCP server in `~/.pi/agent/mcp.json` (stdio or HTTP); the config shows a BoostGraph example |
| Code checks (optional) | `QN_EXTRAS=lens ./install.sh` adds [pi-lens](https://github.com/apmantza/pi-lens): language servers, linters and type checks after each edit. Off by default because it installs those tools on first use |
| Skills | A video-editing skill (ffmpeg, ffprobe, yt-dlp): shot detection, cuts, speed ramps, zooms, captions, grades, beat-synced reels |
| Setup check | `qn doctor`: Node, Pi, llama.cpp, model fit for your RAM, search, local servers found, providers signed in |

## Install

Needs macOS on Apple Silicon, Homebrew, Node 22+ and Python 3.11-3.13. Rust (from [rustup](https://rustup.rs)) is optional: with it the installer builds the Rust launcher, without it the zsh one is used. For local models, a GGUF that fits in memory (file size plus about 3 GB, under two thirds of your RAM). For cloud models, an account with the provider.

```bash
git clone https://github.com/arka6fx/qn.git && cd qn
QN_MODEL=/path/to/model.gguf ./install.sh
qn
```

The installer pins versions (Pi, Qwen Code, a SearXNG commit), installs npm packages without install scripts, backs up any config it replaces, and links `~/.local/bin/qn` to this repo. Settings live in `~/.config/qn/env`.

## Local numbers on a 24 GB M5 Pro

With a 27B Qwen model at 3-bit (12 GB file): about 14-18 tokens/s generating, about 280 tokens/s reading prompts, about 15 GB in use at 64k context. A small fix-and-test task takes one to four minutes. Each extra 32k tokens of context costs about 1.1 GB.

## What it's written in

| Part | Language | Why |
| --- | --- | --- |
| Launcher (`launcher/`) | Rust, one small dependency (`libc`) | Starts and supervises the model server and search in their own process groups, handles Ctrl-C and closed terminals, and always cleans up. A 400 KB binary that starts instantly |
| Agent add-ons (`config/pi/extensions/`) | TypeScript | Pi loads TypeScript extensions directly: permissions, checkpoints and `/undo`, local model discovery |
| Commands and skills (`config/pi/prompts/`, `skills/`) | Markdown | Slash commands and skills are prompt files, easy to read and change |
| Search MCP server (`mcp/`) | Python, standard library only | A tiny bridge from Qwen Code to SearXNG, which is itself Python |
| Fallback launcher (`bin/qn`) | zsh | Same behaviour for machines without Rust |

## How it fits together

```
qn (Rust) ─┬─► llama-server  local GGUF only; 127.0.0.1:8791, own process group, stopped on exit
           ├─► SearXNG       127.0.0.1:8792, own process group, stopped on exit
           └─► Pi ─┬─ model       local, Ollama / LM Studio (found), or any cloud provider
                   ├─ mcp.json    Context7, your servers
                   ├─ extensions  permissions, checkpoints, local models
                   ├─ packages    subagents, web access, todo, questions
                   ├─ prompts/    slash commands
                   └─ skills/     video editing
```

## Credits

Built on [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT), [Pi](https://github.com/earendil-works/pi) (MIT), [pi-subagents](https://github.com/nicobailon/pi-subagents), [pi-web-access](https://github.com/nicobailon/pi-web-access), [rpiv-mono](https://github.com/juicesharp/rpiv-mono) and the optional [pi-lens](https://github.com/apmantza/pi-lens) (all MIT), [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0, installed from source, not bundled) and [Context7](https://github.com/upstash/context7) (MIT). This repo holds only configuration, glue scripts and prompts, under the MIT licence.
