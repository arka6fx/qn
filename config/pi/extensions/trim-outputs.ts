// When the conversation nears the model's context window, shorten the largest tool outputs first and
// leave what the model said and did as it is. Once shortened, an output stays shortened, so the
// model server's prompt cache is not rewritten on every step. The newest output is never touched.
// Off by default until a bench run shows it helps: QN_TRIM=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BUDGET = 0.7; // of the context window; Pi's own compaction starts later
const KEEP = 600; // characters kept from each end of a shortened output
const chars = (message: any): number => JSON.stringify(message.content ?? "").length;
const short = (text: string) => `${text.slice(0, KEEP)}\n[… ${text.length - 2 * KEEP} characters cut to save context; run it again if you need them …]\n${text.slice(-KEEP)}`;

export default function (pi: ExtensionAPI) {
  if (process.env.QN_TRIM !== "1") return;
  const cut = new Set<string>();

  pi.on("context", async (event: any, ctx: any) => {
    const window = ctx.model?.contextWindow;
    if (!window) return;
    const messages = event.messages as any[];
    const shorten = (m: any) => ({ ...m, content: m.content.map((c: any) => (c.type === "text" && c.text.length > 3 * KEEP ? { ...c, text: short(c.text) } : c)) });
    const out = messages.map((m) => (m.role === "toolResult" && cut.has(m.toolCallId) ? shorten(m) : m));
    let size = out.reduce((n, m) => n + chars(m), 0);
    const limit = window * BUDGET * 4; // about four characters a token

    const newest = out.map((m) => m.role).lastIndexOf("toolResult");
    const largest = out
      .map((m, i) => ({ m, i }))
      .filter(({ m, i }) => m.role === "toolResult" && i !== newest && !cut.has(m.toolCallId))
      .sort((a, b) => chars(b.m) - chars(a.m));
    for (const { m, i } of largest) {
      if (size <= limit) break;
      const smaller = shorten(m);
      if (chars(smaller) >= chars(m)) continue;
      size -= chars(m) - chars(smaller);
      out[i] = smaller;
      cut.add(m.toolCallId);
    }
    return { messages: out };
  });
}
