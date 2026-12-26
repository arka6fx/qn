// A time limit for the agent's shell commands. Pi's bash tool has none unless the model asks for one,
// so one command that never ends (a test run stuck in an infinite loop the agent just wrote, a prompt
// waiting for input) holds the whole turn until someone notices. A command the model gave no timeout
// gets QN_CMD_TIMEOUT seconds (default 300); when that limit stops it, the model is told why and how
// to ask for longer. A timeout the model chose itself is left alone.   QN_CMD_TIMEOUT=0 turns this off.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const limit = Number(process.env.QN_CMD_TIMEOUT ?? 300);
  if (!(limit > 0)) return;
  const ours = new Set<string>();

  pi.on("tool_call", async (event: any) => {
    if (event.toolName !== "bash" || !event.input || event.input.timeout != null) return;
    event.input.timeout = limit;
    ours.add(event.toolCallId);
  });

  pi.on("tool_result", async (event: any) => {
    if (!ours.delete(event.toolCallId) || !event.isError) return;
    const said = (event.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    if (!said.includes(`Command timed out after ${limit} seconds`)) return;
    const note = `qn stopped this command at its default limit of ${limit} seconds. If it should have finished by now, it is probably stuck: look for an infinite loop or a command waiting for input before running it again. If it really needs longer, run it again with a larger "timeout".`;
    return { content: [...event.content, { type: "text", text: note }] };
  });
}
