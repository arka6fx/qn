#!/bin/zsh
# Fast checks for this repo: shell syntax, JSON, Python. No model, no network.
set -e
cd "${0:A:h}/.."
zsh -n bin/qn install.sh && echo "ok  shell syntax"
for f in config/**/*.json; do python3 -I -c "import json,sys; json.load(open(sys.argv[1]))" "$f"; done && echo "ok  json"
python3 -I -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" mcp/websearch_mcp.py && echo "ok  python"
! grep -rnE 'sk-[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16}|secret_key: "[0-9a-f]{32,}"' --exclude-dir=.git . && echo "ok  no secrets"
