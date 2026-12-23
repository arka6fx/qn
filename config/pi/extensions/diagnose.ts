// After a command fails, a short separate model call says why, and the agent gets one retry with the
// attempt, the output and that diagnosis in front of it. Once per prompt: if a later command fails
// too, the agent is told to stop and report. (/green is the longer loop for a test command you give.)
// Off by default until a bench run shows it helps: QN_DIAGNOSE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const PROMPT = "You diagnose a failed step of a coding agent. In at most three sentences, say the most likely cause and what to do differently. Do not call tools.";
// Refusals by qn's own rules are not failures to diagnose.
const REFUSED = /Blocked by the permission rules|was not approved|needs approval|^Not run:/;
const text = (content: any[]): string => (content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

export default function (pi: ExtensionAPI) {
  if (process.env.QN_DIAGNOSE !== "1") return;
  let failures = 0;

  pi.on("before_agent_start", async () => {
    failures = 0;
  });

  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "bash" || !event.isError || !ctx.model) return;
    const feedback = text(event.content);
    if (REFUSED.test(feedback)) return;
    const add = (note: string) => ({ content: [...event.content, { type: "text", text: note }] });
    failures++;
    if (failures === 2) return add("This failed too. Do not retry again: say what you tried, what failed and what you would try next.");
    if (failures > 2) return;
    try {
      const reply = await ctx.modelRegistry.complete(
        ctx.model,
        {
          systemPrompt: PROMPT,
          messages: [{ role: "user", content: `Command:\n${event.input?.command ?? ""}\n\nOutput (end):\n${feedback.slice(-3000)}`, timestamp: Date.now() }],
        },
        { signal: ctx.signal, maxTokens: 1024 },
      );
      const why = reply.stopReason === "stop" ? text(reply.content).trim() : "";
      if (why) return add(`Diagnosis (from a separate check): ${why}\nTry once more with this in mind.`);
    } catch {
      // No diagnosis is not a reason to fail the turn.
    }
  });
}
