// Stops a stuck model: the same tool call twice in a row is not run again. A third time also ends
// the reply. Anything in between (an edit before rerunning the tests) makes it a new call.
// QN_REPEAT_GUARD=0 turns this off.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  if (process.env.QN_REPEAT_GUARD === "0") return;
  let last = "";
  let repeats = 0;

  pi.on("before_agent_start", async () => {
    last = "";
  });

  pi.on("tool_call", async (event: any) => {
    const call = `${event.toolName} ${JSON.stringify(event.input ?? {})}`;
    repeats = call === last ? repeats + 1 : 0;
    last = call;
    if (!repeats) return;
    return {
      block: true,
      terminate: repeats > 1,
      reason: "Not run: this is the same call as the one just before. Use its result, or change something.",
    };
  });
}
