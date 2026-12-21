// qn's look: the QN banner, a pulsing star spinner, rotating status words with a timer, the tool
// that is running, collapsed thinking (ctrl+t opens it), and "qn" in the terminal title.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";

const ART = [
  " ██████╗  ███╗   ██╗",
  "██╔═══██╗ ████╗  ██║",
  "██║   ██║ ██╔██╗ ██║",
  "██║▄▄ ██║ ██║╚██╗██║",
  "╚██████╔╝ ██║ ╚████║",
  " ╚══▀▀═╝  ╚═╝  ╚═══╝",
];
// Top-to-bottom gradient: electric blue to violet to pink (truecolor).
const GRADIENT: Array<[number, number, number]> = [
  [56, 189, 248], [96, 165, 250], [129, 140, 248], [167, 139, 250], [217, 70, 239], [244, 114, 182],
];
const rgb = ([r, g, b]: [number, number, number], s: string) => `\x1b[38;2;${r};${g};${b}m${s}\x1b[39m`;

const VERBS = [
  "Thinking", "Galloping", "Beep-booping", "Pondering", "Tinkering", "Noodling", "Percolating", "Untangling",
  "Wrangling", "Conjuring", "Spelunking", "Scheming", "Cogitating", "Brewing", "Sleuthing", "Forging",
  "Calibrating", "Riffing", "Mulling", "Hatching", "Distilling", "Weaving", "Crunching", "Compiling thoughts",
];
const STAR = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];

const TOOL_WORDS: Record<string, string> = {
  read: "Reading", write: "Writing", edit: "Editing", bash: "Running", grep: "Searching", find: "Finding",
  ls: "Listing", web_search: "Searching the web", fetch_content: "Reading the page", subagent: "Delegating",
  tool_search: "Looking for a tool", codemode: "Running a script",
};

function toolLabel(name: string, args: any): string {
  if (name.startsWith("mcp__")) {
    const [, server, tool] = name.split("__");
    return `${server}: ${tool?.replace(/_/g, " ")}`;
  }
  const word = TOOL_WORDS[name] ?? `Using ${name}`;
  const target = args?.path ?? args?.file_path ?? args?.command ?? args?.query ?? args?.url ?? "";
  const short = String(target).replace(/\s+/g, " ").slice(0, 48);
  return short ? `${word} ${short}` : word;
}

export default function (pi: ExtensionAPI) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let started = 0;
  let verb = 0;
  let tool: string | undefined;

  const elapsed = () => {
    const s = Math.floor((Date.now() - started) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  };

  pi.on("session_start", async (_event, ctx: any) => {
    if (!ctx.hasUI) return;
    const folder = basename(ctx.cwd ?? process.cwd());
    ctx.ui.setTitle?.(`qn · ${folder}`);
    ctx.ui.setHiddenThinkingLabel?.("∴ Thinking (ctrl+t to open)");
    ctx.ui.setWorkingIndicator?.({ frames: STAR.map((f) => ctx.ui.theme.fg("accent", f)), intervalMs: 110 });
    if (ctx.mode !== "tui") return;
    ctx.ui.setHeader((_tui: any, theme: any) => ({
      render(width: number): string[] {
        const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "no model";
        const dim = (s: string) => theme.fg("dim", s);
        const muted = (s: string) => theme.fg("muted", s);
        if (width < 44) return ["", rgb(GRADIENT[0], "qn") + muted(`  ${model}`), ""];
        const side = [
          "",
          `${theme.bold ? theme.bold("qn") : "qn"} ${dim(`v${process.env.QN_VERSION ?? "dev"}`)}`,
          muted("the coding agent that runs on any model"),
          "",
          `${dim("model ")} ${model}`,
          `${dim("folder")} ${folder}`,
        ];
        const lines = ART.map((l, i) => `  ${rgb(GRADIENT[i], l)}    ${side[i] ?? ""}`);
        const hints = ["/ commands", "ctrl+t thinking", "ctrl+o tool output", "esc stop", "/undo", "/model"];
        return ["", ...lines, "", "  " + dim(hints.join("  ·  ")), ""];
      },
      invalidate() {},
    }));
  });

  const tick = (ctx: any) => {
    const head = tool ?? `${VERBS[verb % VERBS.length]}…`;
    ctx.ui.setWorkingMessage?.(`${head} ${ctx.ui.theme.fg("dim", `(${elapsed()} · esc to interrupt)`)}`);
  };

  pi.on("agent_start", async (_event, ctx: any) => {
    if (!ctx.hasUI) return;
    started = Date.now();
    verb = Math.floor(Math.random() * VERBS.length);
    tool = undefined;
    tick(ctx);
    let n = 0;
    clearInterval(timer);
    timer = setInterval(() => {
      if (++n % 4 === 0 && !tool) verb++; // a new word about every 3 seconds
      tick(ctx);
    }, 750);
  });

  pi.on("tool_execution_start", async (event: any, ctx: any) => {
    if (!ctx.hasUI) return;
    tool = `⏺ ${toolLabel(event.toolName, event.args)}`;
    tick(ctx);
  });

  pi.on("tool_execution_end", async (_event, ctx: any) => {
    if (!ctx.hasUI) return;
    tool = undefined;
    tick(ctx);
  });

  pi.on("agent_end", async (_event, ctx: any) => {
    clearInterval(timer);
    timer = undefined;
    if (ctx.hasUI) ctx.ui.setWorkingMessage?.();
  });
}
