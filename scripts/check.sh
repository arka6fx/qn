#!/bin/zsh
# Fast checks for this repo: shell syntax, JSON, Python. No model, no network.
set -e
cd "${0:A:h}/.."
zsh -n bin/qn install.sh && echo "ok  shell syntax"
for f in config/**/*.json; do python3 -I -c "import json,sys; json.load(open(sys.argv[1]))" "$f"; done && echo "ok  json"
for f in mcp/*.py; do python3 -I -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "$f"; done && echo "ok  python"
! grep -rnE 'sk-[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16}|secret_key: "[0-9a-f]{32,}"' --exclude-dir=.git . && echo "ok  no secrets"
CARGO=$(command -v cargo || ls "$(brew --prefix rustup 2>/dev/null)/bin/cargo" 2>/dev/null || true)
if [[ -n "$CARGO" ]]; then
  export PATH="${CARGO:h}:$PATH"
  (cd launcher && cargo test -q --release 2>&1 | grep -q "test result: ok" && cargo clippy -q --release -- -D warnings) && echo "ok  rust (tests, clippy)"
fi
