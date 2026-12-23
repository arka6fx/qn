#!/bin/zsh
# Fast checks for this repo: shell syntax, JSON, Python, extension tests, secrets, Rust. No model, no network.
# Any failing check exits non-zero.
set -e
cd "${0:A:h}/.."
# zsh -n reads only its first file, so check one at a time.
for f in bin/qn install.sh scripts/check.sh; do zsh -n "$f"; done
echo "ok  shell syntax"
for f in config/**/*.json; do python3 -I -c "import json,sys; json.load(open(sys.argv[1]))" "$f"; done
echo "ok  json"
for f in mcp/*.py bench/run.py; do python3 -I -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "$f"; done
echo "ok  python"
node --test --test-reporter=dot tests/*.test.mjs
echo "ok  extension tests"
# git grep exits 1 for "no match"; 0 (found) and errors both fail. File names only, never the match.
found=0
git grep --untracked -lE 'sk-[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16}|secret_key: "[0-9a-f]{32,}"' || found=$?
if (( found != 1 )); then echo "FAIL  secrets"; exit 1; fi
echo "ok  no secrets"
CARGO=$(command -v cargo || ls "$(brew --prefix rustup 2>/dev/null)/bin/cargo" 2>/dev/null || true)
if [[ -n "$CARGO" ]]; then
  export PATH="${CARGO:h}:$PATH"
  cargo test -q --release --workspace
  cargo clippy -q --release --workspace -- -D warnings
  cargo build -q --release --workspace
  echo "ok  rust (tests, clippy, build)"
else
  echo "skip  rust (no cargo)"
fi
# After the build: the launcher tests drive the Rust binary and the zsh fallback. No model.
node --test --test-reporter=dot tests/*.test.mjs
echo "ok  node tests"
