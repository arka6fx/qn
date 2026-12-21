// Claude Code-style permissions for Pi.
// - Read-only tools (read, grep, find, ls) and read-only shell commands run without asking.
// - Edits, writes and other shell commands ask first: Yes once, or "always" for this session.
// - A deny list is always blocked: secrets files, sudo, force pushes, wiping folders.
// - /mode ask|edits|yolo switches how much is auto-approved (default: ask).
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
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
const alwaysAllowed = new Set<string>(); // "bash:<first word>" or "edit" / "write"

const DENY: RegExp[] = [
  /(^|[\s/'"])\.env(\.[\w.-]+)?($|[\s'"])/, // .env, .env.local ...
  /\bsudo\b/,
  /\bgit\s+push\b.*(--force\b|\s-f\b|--force-with-lease\b)/,
  /\bgit\s+reset\s+--hard\b/,
  /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\/|~|\$HOME)(\s|\/?$)/, // rm -rf / or ~
  /\bmkfs\b|\bdd\s+if=.*\bof=\/dev\//,
  /:\(\)\s*\{\s*:\|:&\s*\};:/, // fork bomb
];

// First words of shell commands that only read.
const READ_ONLY = new Set([
  "ls", "pwd", "cat", "head", "tail", "wc", "grep", "rg", "find", "which", "file", "stat",
  "echo", "tree", "du", "df", "date", "uname", "env", "printenv", "type", "diff", "jq",
  "ffprobe", "node", "python3", // version checks are common; anything else they do is asked below
]);
const GIT_READ_ONLY = /^git\s+(status|diff|log|show|branch|remote|rev-parse|ls-files|blame)\b/;
const VERSION_ONLY = /^\S+\s+(--version|-v|-V|version)\s*$/;

function firstWord(cmd: string) {
  return cmd.trim().split(/\s+/)[0] ?? "";
}

function isReadOnly(cmd: string) {
  const c = cmd.trim();
  if (/[;&|`$><]/.test(c.replace(/2>&1|2>\/dev\/null/g, ""))) return false; // chains and redirects ask
  if (GIT_READ_ONLY.test(c) || VERSION_ONLY.test(c)) return true;
  const w = firstWord(c);
  if (w === "node" || w === "python3") return false; // only their --version is free (above)
  return READ_ONLY.has(w);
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
    const name = event.toolName;
    const input = (event.input ?? {}) as Record<string, unknown>;
    const text = JSON.stringify(input);

    // Deny list: always, in every mode.
    if (name === "bash" || name === "read" || name === "edit" || name === "write") {
      const target = String(input.command ?? input.path ?? "");
      if (DENY.some((re) => re.test(target)) || (name !== "bash" && /(^|\/)\.env(\.|$)/.test(target))) {
        return { block: true, reason: `Blocked by the permission rules: ${target.slice(0, 120)}` };
      }
    }

    if (["read", "grep", "find", "ls"].includes(name)) return;
    if (mode === "yolo") return;

    let key: string;
    let title: string;
    let detail: string;
    if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command;
      if (isReadOnly(cmd)) return;
      key = `bash:${firstWord(cmd)}`;
      title = "Run this command?";
      detail = cmd.length > 400 ? cmd.slice(0, 400) + " …" : cmd;
    } else if (name === "edit" || name === "write") {
      if (mode === "edits") return;
      key = name;
      title = name === "edit" ? "Edit this file?" : "Write this file?";
      detail = String(input.path ?? "");
    } else if (name.startsWith("mcp__")) {
      return; // MCP tools here are read-only lookups (search, docs, code graph)
    } else {
      key = name;
      title = `Allow ${name}?`;
      detail = text.length > 300 ? text.slice(0, 300) + " …" : text;
    }

    if (alwaysAllowed.has(key)) return;
    log(name, "asking", key);
    if (!ctx.hasUI) return { block: true, reason: `${name} needs approval and there is no one to ask` };

    const choice = await ctx.ui.select(`${title}\n${detail}`, ["Yes", `Yes, and don't ask again for ${key.replace("bash:", "")} this session`, "No"]);
    if (choice === "Yes") return;
    if (choice && choice.startsWith("Yes, and")) {
      alwaysAllowed.add(key);
      return;
    }
    return { block: true, reason: `${name} was not approved by the user` };
  }
}
