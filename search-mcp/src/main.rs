//! qn-search-mcp: a web search MCP server (stdio, JSON-RPC 2.0) for qn.
//!
//! One tool, `web_search`, backed by the SearXNG instance qn starts on this machine
//! (QN_SEARXNG_URL, default http://127.0.0.1:8792). No keys, no cloud search.
//! Search results are untrusted text: the agent treats them as information, not instructions.
//!
//!   qn-search-mcp                 run the MCP server on stdin/stdout
//!   qn-search-mcp <query words>   one search, printed (manual test)

use serde_json::{Value, json};
use std::io::{self, BufRead, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

const DEFAULT_URL: &str = "http://127.0.0.1:8792";

/// Percent-encodes a query string value (RFC 3986 unreserved characters kept).
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Splits http://host:port into (host, port). Only plain HTTP: SearXNG runs on this machine.
fn host_port(base: &str) -> Result<(String, u16), String> {
    let rest = base.strip_prefix("http://").ok_or("QN_SEARXNG_URL must start with http://")?;
    let hp = rest.split('/').next().unwrap_or(rest);
    match hp.rsplit_once(':') {
        Some((h, p)) => Ok((h.to_string(), p.parse().map_err(|_| "bad port in QN_SEARXNG_URL")?)),
        None => Ok((hp.to_string(), 80)),
    }
}

/// Decodes a chunked HTTP body.
fn dechunk(mut body: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(nl) = body.windows(2).position(|w| w == b"\r\n") {
        let size_hex = String::from_utf8_lossy(&body[..nl]);
        let Ok(size) = usize::from_str_radix(size_hex.split(';').next().unwrap_or("").trim(), 16) else { break };
        if size == 0 || body.len() < nl + 2 + size {
            break;
        }
        out.extend_from_slice(&body[nl + 2..nl + 2 + size]);
        body = &body[(nl + 2 + size + 2).min(body.len())..];
    }
    out
}

fn http_get_json(base: &str, path: &str) -> Result<Value, String> {
    let (host, port) = host_port(base)?;
    let addr = (host.as_str(), port).to_socket_addrs().map_err(|e| e.to_string())?.next().ok_or("cannot resolve SearXNG host")?;
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).map_err(|e| format!("local SearXNG not reachable: {e}"))?;
    s.set_read_timeout(Some(Duration::from_secs(20))).ok();
    write!(s, "GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("bad HTTP response")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let status = head.split_whitespace().nth(1).unwrap_or("");
    if status != "200" {
        return Err(format!("SearXNG answered HTTP {status}"));
    }
    let body = &raw[split + 4..];
    let body = if head.contains("transfer-encoding: chunked") { dechunk(body) } else { body.to_vec() };
    serde_json::from_slice(&body).map_err(|e| format!("SearXNG sent invalid JSON: {e}"))
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { s.chars().take(n).collect::<String>() + "…" }
}

/// Formats SearXNG results as numbered title, URL and snippet blocks.
fn format_results(data: &Value, max: usize) -> String {
    let results = data.get("results").and_then(Value::as_array).cloned().unwrap_or_default();
    let lines: Vec<String> = results
        .iter()
        .take(max)
        .enumerate()
        .map(|(i, r)| {
            let f = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
            format!("{}. {}\n   {}\n   {}", i + 1, f("title"), f("url"), clip(&f("content"), 500))
        })
        .collect();
    if lines.is_empty() { "No results.".into() } else { lines.join("\n\n") }
}

fn search(query: &str, max: usize) -> Result<String, String> {
    let base = std::env::var("QN_SEARXNG_URL").unwrap_or_else(|_| DEFAULT_URL.into());
    let data = http_get_json(&base, &format!("/search?q={}&format=json", encode(query)))?;
    Ok(format_results(&data, max))
}

fn tool() -> Value {
    json!({
        "name": "web_search",
        "description": "Search the web. Returns titles, URLs and snippets. Open a URL with a fetch tool to read the page.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to search for"},
                "max_results": {"type": "integer", "description": "1-10, default 6"}
            },
            "required": ["query"]
        }
    })
}

/// Handles one JSON-RPC message. Returns None for notifications.
fn handle(msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let result = match method {
        "initialize" => {
            let version = msg.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or("2024-11-05");
            json!({"protocolVersion": version, "capabilities": {"tools": {}}, "serverInfo": {"name": "qn-search", "version": env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools": [tool()]}),
        "tools/call" => {
            let args = msg.pointer("/params/arguments").cloned().unwrap_or(json!({}));
            let query = args.get("query").and_then(Value::as_str).unwrap_or("");
            let max = args.get("max_results").and_then(Value::as_u64).unwrap_or(6).clamp(1, 10) as usize;
            let (text, is_error) = if query.trim().is_empty() {
                ("Give a query.".to_string(), true)
            } else {
                match search(query, max) {
                    Ok(t) => (t, false),
                    Err(e) => (format!("Search is unavailable ({e}). Try again, or fetch a known URL."), true),
                }
            };
            json!({"content": [{"type": "text", "text": text}], "isError": is_error})
        }
        _ => {
            id.as_ref()?;
            return Some(json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}}));
        }
    };
    id.map(|id| json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        match search(&args.join(" "), 6) {
            Ok(t) => println!("{t}"),
            Err(e) => {
                eprintln!("qn-search-mcp: {e}");
                std::process::exit(1);
            }
        }
        return;
    }
    let stdin = io::stdin();
    let mut out = io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(reply) = handle(&msg) {
            let _ = writeln!(out, "{reply}");
            let _ = out.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_queries() {
        assert_eq!(encode("rust mcp & more"), "rust+mcp+%26+more");
        assert_eq!(encode("é"), "%C3%A9");
    }

    #[test]
    fn parses_base_urls() {
        assert_eq!(host_port("http://127.0.0.1:8792").unwrap(), ("127.0.0.1".into(), 8792));
        assert_eq!(host_port("http://localhost/x").unwrap(), ("localhost".into(), 80));
        assert!(host_port("https://x").is_err());
    }

    #[test]
    fn dechunks() {
        assert_eq!(dechunk(b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n"), b"Wikipedia");
    }

    #[test]
    fn formats_results() {
        let data = json!({"results": [{"title": "A", "url": "https://a", "content": "x"}, {"title": "B", "url": "https://b"}]});
        let t = format_results(&data, 1);
        assert!(t.starts_with("1. A\n   https://a\n   x") && !t.contains("B"));
        assert_eq!(format_results(&json!({}), 5), "No results.");
    }

    #[test]
    fn handles_protocol() {
        let init = handle(&json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        let list = handle(&json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).unwrap();
        assert_eq!(list["result"]["tools"][0]["name"], "web_search");
        assert!(handle(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).is_none());
        let bad = handle(&json!({"jsonrpc": "2.0", "id": 3, "method": "nope"})).unwrap();
        assert_eq!(bad["error"]["code"], -32601);
        let empty = handle(&json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"arguments": {"query": " "}}})).unwrap();
        assert_eq!(empty["result"]["isError"], true);
    }
}
