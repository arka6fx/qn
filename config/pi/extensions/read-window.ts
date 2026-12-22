// Smaller reads for local models. A local model reads prompts at a few hundred tokens a second, so
// one whole 2,000-line file costs close to a minute before it can answer. When a local model reads a
// file without choosing lines, it gets the first QN_READ_LINES lines (default 400); Pi's result says
// how to continue with offset, and AGENTS.md tells it to search first and read the part it needs.
// Cloud models read files whole as usual.   QN_READ_LINES=0 turns this off.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const lines = Number(process.env.QN_READ_LINES ?? 400);
  if (!lines) return;
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "read" || ctx.model?.provider !== "local") return;
    if (event.input && event.input.limit == null) event.input.limit = lines;
  });
}
