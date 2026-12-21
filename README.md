# qn

A local coding agent for the terminal on an Apple Silicon Mac. One command, `qn`, starts a GGUF model on llama.cpp with Metal, a private web search, and a full agent harness ([Pi](https://github.com/earendil-works/pi), or [Qwen Code](https://github.com/QwenLM/qwen-code) as an alternative). Everything runs on your machine: no accounts, no API keys, nothing left running when you quit.

```bash
qn                       # agent in the current folder
qn "explain src/app.ts"  # one task, then exit (read-only)
qn -y "fix the failing test"   # one task, auto-approving edits and commands
qn qwen                  # the same model in Qwen Code
qn chat                  # plain chat, no tools
```

## What you get

| Area | How |
| --- | --- |
| Model | Any GGUF on llama.cpp (`llama-server`), all layers on the GPU, flash attention, 8-bit KV cache, 64k context, capped thinking budget so small models don't loop |
| Agent loop | Pi: read, write, edit, bash, grep, find, ls; streaming; steering mid-reply; sessions as a tree (`/tree`, `/fork`, `/clone`, `/resume`) |
| Context management | Automatic compaction before the window fills, `/compact [focus]` on demand, recent turns kept verbatim |
| Memory | `AGENTS.md` and `CLAUDE.md` from the project and its parents, plus a global `~/.pi/agent/AGENTS.md` |
| Permissions | Claude Code-style gate: reads run freely; edits and commands ask (yes / always this session / no); a deny list blocks secrets files, `sudo`, force pushes and wiping folders; `/mode ask\|edits\|yolo`; a decision log without contents |
| Slash commands | Pi's built-ins plus `/init`, `/plan`, `/review`, `/security-review`, `/commit`, `/test`, `/fix`, `/explain`, `/pr` |
| Subagents | [pi-subagents](https://github.com/nicobailon/pi-subagents): delegate to focused child agents, in the foreground or background |
| Web search | A local [SearXNG](https://github.com/searxng/searxng) (started and stopped with `qn`), exposed as an MCP tool |
| Docs lookup | [Context7](https://github.com/upstash/context7) MCP for current library docs |
| Code intelligence | Any MCP server you add to `~/.pi/agent/mcp.json` (the config shows a BoostGraph example) |
| Skills | A video-editing skill (ffmpeg, ffprobe, yt-dlp): shot detection, cuts, speed ramps, zooms, captions, grades, beat-synced reels |

## Install

Needs macOS on Apple Silicon, Homebrew, Node 22+, Python 3.11-3.13, and a GGUF model that fits in memory (model file + about 3 GB, under two thirds of your RAM is a good rule).

```bash
git clone https://github.com/arka6fx/qn.git && cd qn
QN_MODEL=/path/to/model.gguf ./install.sh
qn
```

The installer pins versions (Pi, Qwen Code, a SearXNG commit), installs npm packages without install scripts, backs up any config it replaces, and links `~/.local/bin/qn` to this repo. Settings live in `~/.config/qn/env`.

## Numbers on a 24 GB M5 Pro

With a 27B model at 3-bit (12 GB file): about 14-18 tokens/s generating, about 280 tokens/s reading prompts, about 15 GB in use at 64k context. A small fix-and-test task takes one to four minutes. Each extra 32k tokens of context costs about 1.1 GB.

## How it fits together

```
qn ──► llama-server (127.0.0.1:8791, own process group, stopped on exit)
   ├─► SearXNG      (127.0.0.1:8792, own process group, stopped on exit)
   └─► Pi  ── models.json  → local llama-server (OpenAI-compatible)
          ── mcp.json      → websearch (SearXNG), Context7, your servers
          ── extensions/   → permissions gate, pi-subagents
          ── prompts/      → slash commands
          ── skills/       → video-editing
```

## Credits

Built on [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT), [Pi](https://github.com/earendil-works/pi) (MIT), [pi-subagents](https://github.com/nicobailon/pi-subagents) (MIT), [Qwen Code](https://github.com/QwenLM/qwen-code) (Apache-2.0), [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0, installed from source, not bundled) and [Context7](https://github.com/upstash/context7) (MIT). This repo holds only configuration, glue scripts and prompts, under the MIT licence.
