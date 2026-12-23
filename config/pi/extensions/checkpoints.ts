// File checkpoints and /undo, like rewinding in Claude Code.
// Before the agent's edit or write tools change a file, its earlier content is kept in memory
// (never written to disk). Each prompt you send is one checkpoint.
//   /undo          put back every file the last checkpoint changed (asks first)
//   /checkpoints   list checkpoints and the files each one changed
// Changes made by shell commands are not tracked; use git for those.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

type Snapshot = { path: string; before: Buffer | null }; // null = the file did not exist
type Checkpoint = { label: string; at: Date; files: Map<string, Snapshot> };

const MAX_FILE = 5 * 1024 * 1024;
const MAX_CHECKPOINTS = 50;

export default function (pi: ExtensionAPI) {
  const stack: Checkpoint[] = [];
  let current: Checkpoint | null = null;
  const pending = new Map<string, Snapshot>(); // by tool call, until it has run

  pi.on("before_agent_start", async (event: any) => {
    const prompt = String(event.prompt ?? "").replace(/\s+/g, " ").trim();
    current = { label: prompt.slice(0, 60) || "(run)", at: new Date(), files: new Map() };
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "edit" && event.toolName !== "write") return;
    const raw = String(event.input?.path ?? event.input?.file_path ?? "");
    if (!raw) return;
    const path = isAbsolute(raw) ? raw : resolve(ctx.cwd ?? process.cwd(), raw);
    if (!current) current = { label: "(run)", at: new Date(), files: new Map() };
    if (current.files.has(path)) return; // keep the state from before the first change
    let before: Buffer | null = null;
    if (existsSync(path)) {
      if (statSync(path).size > MAX_FILE) return;
      before = readFileSync(path);
    }
    pending.set(String(event.toolCallId), { path, before });
  });

  // A call that was blocked or failed changed nothing: recording it could undo your own later edit.
  pi.on("tool_result", async (event: any) => {
    const snap = pending.get(String(event.toolCallId));
    if (!snap) return;
    pending.delete(String(event.toolCallId));
    if (event.isError || !current || current.files.has(snap.path)) return;
    current.files.set(snap.path, snap);
    if (!stack.includes(current)) {
      stack.push(current);
      if (stack.length > MAX_CHECKPOINTS) stack.shift();
    }
  });

  pi.registerCommand("checkpoints", {
    description: "List file checkpoints from this session",
    handler: async (_args: string, ctx: any) => {
      if (!stack.length) return ctx.ui.notify("No file changes yet in this session.", "info");
      const cwd = ctx.cwd ?? process.cwd();
      const lines = stack.map((c, i) => `${i + 1}. ${c.at.toLocaleTimeString()}  "${c.label}"  ${[...c.files.keys()].map((p) => relative(cwd, p)).join(", ")}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.registerCommand("undo", {
    description: "Put back the files the last prompt changed",
    handler: async (_args: string, ctx: any) => {
      const cp = stack[stack.length - 1];
      if (!cp) return ctx.ui.notify("Nothing to undo.", "info");
      const cwd = ctx.cwd ?? process.cwd();
      const names = [...cp.files.keys()].map((p) => relative(cwd, p));
      const ok = ctx.hasUI ? await ctx.ui.confirm(`Undo "${cp.label}"?`, `Restores ${names.length} file(s): ${names.join(", ")}`) : true;
      if (!ok) return;
      for (const s of cp.files.values()) {
        if (s.before === null) {
          if (existsSync(s.path)) unlinkSync(s.path);
        } else {
          mkdirSync(dirname(s.path), { recursive: true });
          writeFileSync(s.path, s.before);
        }
      }
      stack.pop();
      if (current === cp) current = null;
      ctx.ui.notify(`Restored ${names.length} file(s). The conversation is unchanged; tell the agent what you undid if it matters.`, "info");
    },
  });
}
