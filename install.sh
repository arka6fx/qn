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
  print -r -- "QN_THINK=2048                # thinking budget per reply, tokens" >> "$CONF/env"
elif [[ -n "$QN_MODEL" ]]; then
  sed -i '' "s|^QN_MODEL=.*|QN_MODEL=\"$QN_MODEL\"|" "$CONF/env"
fi
cp "$REPO/mcp/websearch_mcp.py" "$SHARE/websearch_mcp.py"

# Pi
for f in models.json settings.json mcp.json AGENTS.md; do place "$REPO/config/pi/$f" "$PI_DIR/$f"; done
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
# The launcher is Rust (launcher/). Without a Rust toolchain, the zsh version in bin/qn does the same job.
CARGO=$(command -v cargo || ls "$(brew --prefix rustup 2>/dev/null)/bin/cargo" 2>/dev/null || true)
if [[ -n "$CARGO" ]] && PATH="${CARGO:h}:$PATH" "$CARGO" build -q --release --manifest-path "$REPO/launcher/Cargo.toml"; then
  ln -sf "$REPO/launcher/target/release/qn" "$HOME/.local/bin/qn"
  echo "  qn: Rust launcher"
else
  ln -sf "$REPO/bin/qn" "$HOME/.local/bin/qn"
  echo "  qn: zsh launcher (install Rust from https://rustup.rs for the Rust one)"
fi
[[ ":$PATH:" == *":$HOME/.local/bin:"* ]] || echo 'Add ~/.local/bin to your PATH:  echo '\''export PATH="$HOME/.local/bin:$PATH"'\'' >> ~/.zshrc'

grep -q '^QN_MODEL=""' "$CONF/env" && echo "Done. For a local model set QN_MODEL in $CONF/env; for a cloud model run: qn login <provider>" || say "Done. Run: qn"
