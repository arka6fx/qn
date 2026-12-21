#!/usr/bin/env python3
"""Tiny MCP server (stdio) giving the local agent a web search tool.

One tool, web_search, backed by the SearXNG instance qn starts on this Mac
(127.0.0.1:8792). If that is down and a Tavily key exists (~/.config/qn/tavily.key
or TAVILY_API_KEY), Tavily is used instead. Standard library only.
Search results are untrusted text: the agent treats them as information.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

KEY_FILE = os.path.expanduser("~/.config/qn/tavily.key")


def api_key():
    key = os.environ.get("TAVILY_API_KEY", "").strip()
    if not key and os.path.exists(KEY_FILE):
        key = open(KEY_FILE).read().strip()
    return key


SEARXNG = os.environ.get("QN_SEARXNG_URL", "http://127.0.0.1:8792")


def searxng(query, max_results):
    url = SEARXNG + "/search?" + urllib.parse.urlencode({"q": query, "format": "json"})
    with urllib.request.urlopen(url, timeout=20) as r:
        data = json.load(r)
    return data.get("results", [])[:max_results]


def tavily(query, max_results, key):
    body = json.dumps({"query": query, "max_results": max_results}).encode()
    req = urllib.request.Request(
        "https://api.tavily.com/search", data=body,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r).get("results", [])


def search(query, max_results=6):
    """SearXNG on this Mac first; Tavily only if SearXNG is down and a key exists."""
    try:
        results = searxng(query, max_results)
    except Exception as e:
        key = api_key()
        if not key:
            return f"Search is unavailable (local SearXNG not reachable: {e}). Try again, or use web_fetch on a known URL."
        results = tavily(query, max_results, key)
    out = [f"{i}. {x.get('title', '')}\n   {x.get('url', '')}\n   {(x.get('content') or '')[:500]}"
           for i, x in enumerate(results, 1)]
    return "\n\n".join(out) or "No results."


TOOL = {
    "name": "web_search",
    "description": "Search the web. Returns titles, URLs and snippets. Open a URL with web_fetch to read the page.",
    "inputSchema": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to search for"},
            "max_results": {"type": "integer", "description": "1-10, default 6"},
        },
        "required": ["query"],
    },
}


def handle(msg):
    method, mid = msg.get("method"), msg.get("id")
    if method == "initialize":
        version = msg.get("params", {}).get("protocolVersion", "2024-11-05")
        return {"protocolVersion": version, "capabilities": {"tools": {}},
                "serverInfo": {"name": "qn-websearch", "version": "1.0"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        args = msg.get("params", {}).get("arguments", {}) or {}
        try:
            n = max(1, min(10, int(args.get("max_results", 6))))
            text, err = search(str(args.get("query", "")), n), False
        except Exception as e:  # network errors go back to the model as text
            text, err = f"Search failed: {e}", True
        return {"content": [{"type": "text", "text": text}], "isError": err}
    if mid is None:
        return None  # a notification
    raise LookupError(method)


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        try:
            result = handle(msg)
            if msg.get("id") is None:
                continue
            reply = {"jsonrpc": "2.0", "id": msg["id"], "result": result}
        except LookupError:
            reply = {"jsonrpc": "2.0", "id": msg.get("id"),
                     "error": {"code": -32601, "message": "Method not found"}}
        sys.stdout.write(json.dumps(reply) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    if len(sys.argv) > 1:  # quick manual test: websearch_mcp.py some query
        print(search(" ".join(sys.argv[1:])))
    else:
        main()
