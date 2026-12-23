// Claude Code-style permissions for Pi.
// - Read-only tools (read, grep, find, ls) and read-only shell commands run without asking.
// - Edits, writes and other shell commands ask first: Yes once, or "always" for this session.
// - A deny list is always blocked: secrets files, sudo, force pushes, wiping folders.
// - MCP tools that only look things up run freely; browser, computer and unknown servers ask.
// This is a guard against mistakes, not a sandbox: a command you approve can do anything you can.
// - /mode ask|edits|yolo switches how much is auto-approved (default: ask).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Decision log: time, tool, decision, and the approval key (first word of a command), never full commands or file contents.
const LOG_DIR = join(homedir(), ".local", "state", "qn");
function log(tool: string, decision: string, key = "") {
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFileSync(join(LOG_DIR, "permissions.log"), `${new Date().toISOString()} ${tool} ${decision} ${key}\n`);
  } catch {}
}

type Mode = "ask" | "edits" | "yolo";
let mode: Mode = (["ask", "edits", "yolo"].includes(process.env.QN_MODE ?? "") ? process.env.QN_MODE : "ask") as Mode;
const alwaysAllowed = new Set<string>(); // "bash:<first word>", "edit", "write" or "mcp:<server>"

// .env, .env.local, .env* ... but not the placeholder files .env.example, .env.sample, .env.template.
const SECRET_FILE = /(^|[\s\/'"=:<(])\.env(?!\.(?:example|sample|template)(?![\w.*?-]))(\.[\w-]+)*(?=$|[\s\/'"*?;|&)<>])/;

const DENY: RegExp[] = [
  SECRET_FILE,
  /\bsudo\b/,
  /\bgit\s+push\b.*(--force\b|\s-f\b|--force-with-lease\b)/,
  /\bgit\s+reset\s+--hard\b/,
  /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\/|~|\$HOME)(\s|\/?$)/, // rm -rf / or ~
  /\bmkfs\b|\bdd\s+if=.*\bof=\/dev\//,
  /:\(\)\s*\{\s*:\|:&\s*\};:/, // fork bomb
];

// Commands that only read, each with the arguments that would make it write or run something.
const READ_ONLY = new Map<string, RegExp | null>([
  ...["ls", "pwd", "cat", "head", "tail", "wc", "grep", "which", "stat", "echo", "du", "df", "uname", "type", "diff", "jq"].map((c) => [c, null] as const),
  ["find", /\s-(delete|exec|execdir|ok|okdir|fls|fprint0?|fprintf)\b/],
  ["rg", /\s--(pre|hostname-bin)\b/],
  ["tree", /\s-o\b/],
  ["file", /\s(-C|--compile)\b/],
  ["date", /\s(-s|--set)\b|\s\d/],
  ["ffprobe", /\s-o\b/],
]);
const GIT_READ_ONLY = /^git\s+(status|diff|log|show|rev-parse|ls-files|blame)(\s|$)/;
const GIT_LIST_ONLY = /^git\s+(branch(\s+(-a|-r|-v|-vv|--all|--list|--show-current))*|remote(\s+-v|\s+get-url\s+[\w.-]+)?)$/;
const VERSION_ONLY = /^((node|npm|pnpm|python3?|git|cargo|rustc|brew|ffmpeg|llama-server|qn|pi)\s+(--version|-version)|(node|npm|pnpm)\s+-v|go\s+version)$/;

export function isReadOnly(cmd: string): boolean {
  const c = cmd.trim();
  // Chains, substitutions, redirects and second lines ask.
  if (/[;&|`$<>\n\r]/.test(c.replace(/2>&1|2>\/dev\/null/g, ""))) return false;
  if (VERSION_ONLY.test(c) || GIT_LIST_ONLY.test(c)) return true;
  if (GIT_READ_ONLY.test(c)) return !/\s--(output|ext-diff)\b/.test(c);
  const word = c.split(/\s+/)[0] ?? "";
  if (!READ_ONLY.has(word)) return false;
  return !READ_ONLY.get(word)?.test(c);
}

// MCP servers whose tools look things up. Their tools that change something still ask.
const LOOKUP_SERVERS = new Set(["context7", "codegraph", "boost_graph", "scrape", "files"]);
const CHANGES = /(delete|remove|write|update|manage|create)/i;

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

/** Why this call is never allowed, or undefined. */
export function denied(name: string, input: Record<string, unknown>): string | undefined {
  if (name === "bash") {
    const cmd = String(input.command ?? "");
    return DENY.some((re) => re.test(cmd)) ? cmd : undefined;
  }
  let targets: string[] = [];
  if (["read", "edit", "write", "ls", "grep", "find"].includes(name)) {
    targets = strings([input.path, input.file_path, input.glob, name === "find" ? input.pattern : undefined]);
  } else if (name.startsWith("mcp__")) targets = strings(input);
  return targets.find((t) => SECRET_FILE.test(t));
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("mode", {
    description: "Permission mode: ask (default), edits (auto-approve file edits), yolo (approve everything)",
    getArgumentCompletions: (prefix: string) =>
      ["ask", "edits", "yolo"].filter((m) => m.startsWith(prefix)).map((m) => ({ value: m, label: m })),
    handler: async (args, ctx) => {
      const want = (args || "").trim() as Mode;
      if (want === "ask" || want === "edits" || want === "yolo") mode = want;
      ctx.ui.notify(`Permission mode: ${mode}${mode === "yolo" ? " (the deny list still applies)" : ""}`, "info");
      ctx.ui.setStatus("permissions", mode === "ask" ? "" : `mode: ${mode}`);
    },
  });

  pi.on("tool_call", async (event, ctx) => {
    const result = await decide(event, ctx);
    log(event.toolName, result ? "blocked" : "allowed");
    return result;
  });

  async function decide(event: any, ctx: any): Promise<{ block: true; reason: string } | undefined> {
    const name = String(event.toolName);
    const input = (event.input ?? {}) as Record<string, unknown>;

    // Deny list: always, in every mode.
    const hit = denied(name, input);
    if (hit !== undefined) return { block: true, reason: `Blocked by the permission rules: ${hit.slice(0, 120)}` };

    if (["read", "grep", "find", "ls"].includes(name)) return;
    if (mode === "yolo") return;

    const text = JSON.stringify(input);
    const short = text.length > 300 ? text.slice(0, 300) + " …" : text;
    let key: string;
    let title: string;
    let detail: string;
    if (name === "bash") {
      const cmd = String(input.command ?? "");
      if (isReadOnly(cmd)) return;
      key = `bash:${cmd.trim().split(/\s+/)[0] ?? ""}`;
      title = "Run this command?";
      detail = cmd.length > 400 ? cmd.slice(0, 400) + " …" : cmd;
    } else if (name === "edit" || name === "write") {
      if (mode === "edits") return;
      key = name;
      title = name === "edit" ? "Edit this file?" : "Write this file?";
      detail = String(input.path ?? "");
    } else if (name.startsWith("mcp__")) {
      const [, server, ...tool] = name.split("__");
      if (LOOKUP_SERVERS.has(server) && !CHANGES.test(tool.join("__"))) return;
      key = `mcp:${server}`;
      title = `Allow ${server}: ${tool.join(" ")}?`;
      detail = short;
    } else {
      key = name;
      title = `Allow ${name}?`;
      detail = short;
    }

    if (alwaysAllowed.has(key)) return;
    log(name, "asking", key);
    if (!ctx.hasUI) return { block: true, reason: `${name} needs approval and there is no one to ask` };

    const choice = await ctx.ui.select(`${title}\n${detail}`, ["Yes", `Yes, and don't ask again for ${key.replace(/^(bash|mcp):/, "")} this session`, "No"]);
    if (choice === "Yes") return;
    if (choice && choice.startsWith("Yes, and")) {
      alwaysAllowed.add(key);
      return;
    }
    return { block: true, reason: `${name} was not approved by the user` };
  }
}
