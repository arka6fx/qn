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
| Local server (Ollama, LM Studio, vLLM) | add it under `providers` in `~/.pi/agent/models.json` (OpenAI-compatible) | `qn -m <name>/<model>` |

Set `QN_DEFAULT_MODEL` in `~/.config/qn/env` to change the default. Inside a session, `/model` switches models and `/login` adds a provider. The llama.cpp server and SearXNG start only when they are needed and stop when `qn` exits.

Example local server entry for `~/.pi/agent/models.json`:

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
| Models | Any GGUF on llama.cpp (all layers on the GPU, flash attention, 8-bit KV cache, 64k context, capped thinking so small models don't loop), any OpenAI-compatible local server, or any cloud provider Pi supports |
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

Needs macOS on Apple Silicon, Homebrew, Node 22+ and Python 3.11-3.13. For local models, a GGUF that fits in memory (file size plus about 3 GB, under two thirds of your RAM). For cloud models, an account with the provider.

```bash
git clone https://github.com/arka6fx/qn.git && cd qn
QN_MODEL=/path/to/model.gguf ./install.sh
qn
```

The installer pins versions (Pi, Qwen Code, a SearXNG commit), installs npm packages without install scripts, backs up any config it replaces, and links `~/.local/bin/qn` to this repo. Settings live in `~/.config/qn/env`.

## Local numbers on a 24 GB M5 Pro

With a 27B Qwen model at 3-bit (12 GB file): about 14-18 tokens/s generating, about 280 tokens/s reading prompts, about 15 GB in use at 64k context. A small fix-and-test task takes one to four minutes. Each extra 32k tokens of context costs about 1.1 GB.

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
