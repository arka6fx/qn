// Fewer tokens from shell output, with RTK (github.com/rtk-ai/rtk, Apache-2.0, written in Rust).
// When the agent runs a command RTK knows (git, ls, tree, cargo, npm, pytest, go, docker and many
// more), it is rewritten to its RTK form, which prints the same facts in far fewer tokens (often
// 60-90% less). Commands RTK does not know run unchanged. Without rtk installed, this does nothing.
//   /tokens        RTK's savings so far (rtk gain)
//   QN_RTK=0       turn it off
// Loaded after permissions.ts (files load in name order), so you approve the original command.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";

function rtkPath(): string | null {
  for (const p of ["/opt/homebrew/bin/rtk", "/usr/local/bin/rtk", `${process.env.HOME}/.cargo/bin/rtk`]) {
    try {
      execFileSync(p, ["--version"], { stdio: "ignore", timeout: 2000 });
      return p;
    } catch {}
  }
  return null;
}

export default function (pi: ExtensionAPI) {
  if (process.env.QN_RTK === "0") return;
  const rtk = rtkPath();
  if (!rtk) return;

  pi.on("tool_call", async (event: any) => {
    if (event.toolName !== "bash") return;
    const cmd = String(event.input?.command ?? "");
    if (!cmd || cmd.startsWith("rtk ")) return;
    let out = "";
    try {
      out = execFileSync(rtk, ["rewrite", cmd], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    } catch (e: any) {
      out = typeof e?.stdout === "string" ? e.stdout : ""; // rtk rewrite exits non-zero even when it rewrites
    }
    const rewritten = out.trim();
    if (rewritten && rewritten !== cmd && rewritten.startsWith("rtk ")) event.input.command = rewritten;
  });

  pi.registerCommand("tokens", {
    description: "Show how many tokens RTK has saved",
    handler: async (_args: string, ctx: any) => {
      let text = "";
      try {
        text = execFileSync(rtk, ["gain"], { encoding: "utf8", timeout: 5000 });
      } catch (e: any) {
        text = String(e?.stdout ?? e?.message ?? e);
      }
      ctx.ui.notify(text.trim() || "No savings recorded yet.", "info");
    },
  });
}
