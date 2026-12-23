#!/bin/zsh
# Install qn on macOS (Apple Silicon): llama.cpp, Pi, Qwen Code, local SearXNG search, and qn's config.
# Safe to re-run. Existing config files are backed up to *.bak before being replaced.
#   ./install.sh                     install everything
#   QN_MODEL=/path/model.gguf ./install.sh   also set the model path
set -e
REPO="${0:A:h}"
SHARE="$HOME/.local/share/qn"
CONF="$HOME/.config/qn"
PI_DIR="$HOME/.pi/agent"
QWEN_DIR="$HOME/.qwen"

PI_VERSION=1.10.0
QWEN_VERSION=0.30.9
SEARXNG_COMMIT=7338ddb4683a620c534c4803b7c29dc091949131

say() { print -P "%F{blue}==>%f $*"; }
need() { command -v "$1" >/dev/null || { echo "Missing $1. $2" >&2; exit 1; }; }
place() { # place SRC DEST: copy, keeping a backup of a different existing file
  mkdir -p "${2:h}"
  if [[ -e "$2" ]] && ! cmp -s "$1" "$2"; then cp "$2" "$2.bak"; fi
  cp "$1" "$2"
}

need brew "Install Homebrew first: https://brew.sh"
need node "Install Node 22 or newer."
need git ""
(( ${$(node -p 'process.versions.node.split(".")[0]')} >= 22 )) || { echo "Node 22+ is needed." >&2; exit 1; }

say "llama.cpp and ffmpeg (Homebrew)"
command -v llama-server >/dev/null || brew install llama.cpp
command -v ffmpeg >/dev/null || brew install ffmpeg
command -v yt-dlp >/dev/null || brew install yt-dlp

say "Pi $PI_VERSION and Qwen Code $QWEN_VERSION (npm, no install scripts)"
mkdir -p "$SHARE/pi"
npm install --prefix "$SHARE/pi" --ignore-scripts --no-fund --no-audit "@earendil-works/pi-coding-agent@$PI_VERSION" >/dev/null
npm install --prefix "$SHARE" --ignore-scripts --no-fund --no-audit "@qwen-code/qwen-code@$QWEN_VERSION" >/dev/null

say "SearXNG (local web search) at a pinned commit"
if [[ ! -d "$SHARE/searxng/.git" ]]; then
  git clone -q --filter=blob:none https://github.com/searxng/searxng.git "$SHARE/searxng"
fi
git -C "$SHARE/searxng" fetch -q origin && git -C "$SHARE/searxng" checkout -q "$SEARXNG_COMMIT"
PY=$(command -v python3.12 || command -v python3.13 || command -v python3.11 || true)
[[ -n "$PY" ]] || { echo "SearXNG needs Python 3.11-3.13 (brew install python@3.12)." >&2; exit 1; }
if command -v uv >/dev/null; then
  [[ -d "$SHARE/searxng-venv" ]] || uv venv -q --python "$PY" "$SHARE/searxng-venv"
  VIRTUAL_ENV="$SHARE/searxng-venv" uv pip install -q -r "$SHARE/searxng/requirements.txt" setuptools wheel pybind11
  VIRTUAL_ENV="$SHARE/searxng-venv" uv pip install -q --no-build-isolation "$SHARE/searxng"
else
  [[ -d "$SHARE/searxng-venv" ]] || "$PY" -m venv "$SHARE/searxng-venv"
  "$SHARE/searxng-venv/bin/pip" install -q -r "$SHARE/searxng/requirements.txt" setuptools wheel pybind11
  "$SHARE/searxng-venv/bin/pip" install -q --no-build-isolation "$SHARE/searxng"
fi

say "Agent tools: browser, DevTools, scraping, file conversion (MCP servers, pinned)"
mkdir -p "$SHARE/mcp"
npm install --prefix "$SHARE/mcp" --ignore-scripts --no-fund --no-audit \
  @playwright/mcp@0.0.88 chrome-devtools-mcp@1.17.0 firecrawl-mcp@3.46.0 >/dev/null
if [[ ",$QN_EXTRAS," == *,computer,* ]]; then   # computer use: opt-in, it moves your mouse and keyboard
  npm install --prefix "$SHARE/mcp" --ignore-scripts --no-fund --no-audit @steipete/peekaboo@4.9.12 >/dev/null
  chmod +x "$SHARE/mcp/node_modules/@steipete/peekaboo/peekaboo" "$SHARE/mcp/node_modules/@steipete/peekaboo/peekaboo-mcp.js"
fi
# Crawl4AI and MarkItDown, about 850 MB (mostly Playwright's drivers). They drive your installed Chrome.
if command -v uv >/dev/null; then
  [[ -d "$SHARE/tools-venv" ]] || uv venv -q --python "$PY" "$SHARE/tools-venv"
  VIRTUAL_ENV="$SHARE/tools-venv" uv pip install -q "crawl4ai==0.9.6" "markitdown-mcp==0.0.1a9" "markitdown[pdf,docx,xlsx,pptx]==0.1.10"
else
  [[ -d "$SHARE/tools-venv" ]] || "$PY" -m venv "$SHARE/tools-venv"
  "$SHARE/tools-venv/bin/pip" install -q "crawl4ai==0.9.6" "markitdown-mcp==0.0.1a9" "markitdown[pdf,docx,xlsx,pptx]==0.1.10"
fi
cp "$REPO/mcp/scrape_mcp.py" "$SHARE/scrape_mcp.py"
# Code knowledge graph (codebase-memory-mcp, MIT, C): release binary, checksum verified; no web UI, no hooks.
CG_VER=v0.13.0; CG="$SHARE/codegraph"; mkdir -p "$CG"
if [[ ! -x "$CG/codebase-memory-mcp" ]]; then
  arch=$( [[ $(uname -m) == arm64 ]] && echo arm64 || echo amd64 ); tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/cg.tgz" "https://github.com/DeusData/codebase-memory-mcp/releases/download/$CG_VER/codebase-memory-mcp-darwin-$arch.tar.gz"
  curl -fsSL -o "$tmp/sums" "https://github.com/DeusData/codebase-memory-mcp/releases/download/$CG_VER/checksums.txt"
  want=$(grep "codebase-memory-mcp-darwin-$arch.tar.gz\$" "$tmp/sums" | cut -d' ' -f1)
  [[ "$(shasum -a 256 "$tmp/cg.tgz" | cut -d' ' -f1)" == "$want" ]] || { echo "codebase-memory-mcp checksum mismatch" >&2; exit 1; }
  tar -xzf "$tmp/cg.tgz" -C "$CG" codebase-memory-mcp LICENSE && rm -rf "$tmp"
fi
"$CG/codebase-memory-mcp" config set ui_enabled false >/dev/null
"$CG/codebase-memory-mcp" config set install_hooks false >/dev/null
# RTK (Apache-2.0, Rust): compresses shell output before the model reads it. Core CLI only.
command -v rtk >/dev/null || brew install rtk
mkdir -p "$HOME/.local/state/qn/browser"

say "Config"
mkdir -p "$CONF" && chmod 700 "$CONF"
if [[ ! -f "$CONF/searxng.yml" ]]; then
  sed "s/__GENERATED_AT_INSTALL__/$(openssl rand -hex 32)/" "$REPO/searxng/settings.yml" > "$CONF/searxng.yml"
  chmod 600 "$CONF/searxng.yml"
fi
if [[ ! -f "$CONF/env" ]]; then
  print -r -- "# qn settings" > "$CONF/env"
  print -r -- "QN_MODEL=\"${QN_MODEL:-}\"   # path to a local .gguf model (optional)" >> "$CONF/env"
  print -r -- "# QN_DEFAULT_MODEL=anthropic/claude-sonnet-5-5   # default when -m is not given" >> "$CONF/env"
  print -r -- "QN_CTX=65536                 # context window in tokens" >> "$CONF/env"
  print -r -- "QN_THINK=1024                # thinking budget per reply, tokens" >> "$CONF/env"
elif [[ -n "$QN_MODEL" ]]; then
  sed -i '' "s|^QN_MODEL=.*|QN_MODEL=\"$QN_MODEL\"|" "$CONF/env"
fi
cp "$REPO/mcp/websearch_mcp.py" "$SHARE/websearch_mcp.py"

# Pi
for f in settings.json mcp.json AGENTS.md; do place "$REPO/config/pi/$f" "$PI_DIR/$f"; done
# models.json is where you add your own providers, so an existing one is left alone.
[[ -f "$PI_DIR/models.json" ]] || cp "$REPO/config/pi/models.json" "$PI_DIR/models.json"
for f in "$REPO"/config/pi/extensions/*.ts; do place "$f" "$PI_DIR/extensions/${f:t}"; done
for f in "$REPO"/config/pi/prompts/*.md; do place "$f" "$PI_DIR/prompts/${f:t}"; done
for d in "$REPO"/config/pi/skills/*(/); do mkdir -p "$PI_DIR/skills/${d:t}"; cp -R "$d/" "$PI_DIR/skills/${d:t}/"; done
[[ -f "$PI_DIR/web-search.json" ]] || cp "$REPO/config/pi/web-search.json" "$PI_DIR/web-search.json"
# Open-source Pi packages (all MIT): subagents, web fetch/search/PDF/GitHub, a todo list, structured questions.
for pkg in pi-subagents pi-web-access @juicesharp/rpiv-todo @juicesharp/rpiv-ask-user-question; do
  "$SHARE/pi/node_modules/.bin/pi" install "npm:$pkg" >/dev/null
done
# Optional: QN_EXTRAS=lens ./install.sh adds pi-lens (language servers, linters and type checks after
# each edit). It installs language servers and linters on first use, so it is off by default.
[[ ",$QN_EXTRAS," == *,lens,* ]] && "$SHARE/pi/node_modules/.bin/pi" install npm:pi-lens >/dev/null

# Qwen Code
place "$REPO/config/qwen/settings.json" "$QWEN_DIR/settings.json"
place "$REPO/config/qwen/QWEN.md" "$QWEN_DIR/QWEN.md"
sed -i '' "s|~/.local/share/qn/websearch_mcp.py|$SHARE/websearch_mcp.py|" "$QWEN_DIR/settings.json"

say "qn command"
mkdir -p "$HOME/.local/bin"
# The launcher, web search server and git-history search are Rust (a Cargo workspace: launcher/, search-mcp/, history/).
# Without a Rust toolchain, bin/qn (zsh) and mcp/websearch_mcp.py (Python) do the same jobs.
CARGO=$(command -v cargo || ls "$(brew --prefix rustup 2>/dev/null)/bin/cargo" 2>/dev/null || true)
if [[ -n "$CARGO" ]] && PATH="${CARGO:h}:$PATH" "$CARGO" build -q --release --manifest-path "$REPO/Cargo.toml"; then
  ln -sf "$REPO/target/release/qn" "$HOME/.local/bin/qn"
  cp "$REPO/target/release/qn-search-mcp" "$REPO/target/release/qn-history" "$SHARE/"
  python3 -I - "$QWEN_DIR/settings.json" "$SHARE/qn-search-mcp" <<'PY'
import json, sys
p, exe = sys.argv[1], sys.argv[2]
s = json.load(open(p)); s["mcpServers"]["websearch"] = {"command": exe, "args": []}
json.dump(s, open(p, "w"), indent=2)
PY
  echo "  qn: Rust launcher, search server and git-history search"
else
  ln -sf "$REPO/bin/qn" "$HOME/.local/bin/qn"
  echo "  qn: zsh launcher (install Rust from https://rustup.rs for the Rust one)"
fi
[[ ":$PATH:" == *":$HOME/.local/bin:"* ]] || echo 'Add ~/.local/bin to your PATH:  echo '\''export PATH="$HOME/.local/bin:$PATH"'\'' >> ~/.zshrc'

grep -q '^QN_MODEL=""' "$CONF/env" && echo "Done. For a local model set QN_MODEL in $CONF/env; for a cloud model run: qn login <provider>" || say "Done. Run: qn"
