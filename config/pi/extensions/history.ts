// git_history: the agent can look up past commits about a topic before changing code, to follow how
// this repository already solved similar problems. The idea comes from Noah Shinn's gcl and gitm
// (search over commit messages); this is qn's own implementation, the Rust qn-history binary
// (BM25 over commit subjects, bodies and touched paths, no keys, no network).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { join } from "node:path";

const HOME = process.env.HOME ?? "";
const BIN = [join(HOME, ".local/share/qn/qn-history"), join(HOME, "projects/qn/target/release/qn-history")].find(existsSync);

export default function (pi: ExtensionAPI) {
  if (!BIN) return;
  pi.registerTool({
    name: "git_history",
    label: "Git history",
    description:
      "Search this repository's past commits (messages and the files they touched) by keywords, best match first. Use it before a change to find how similar changes were made, then `git show <hash>` the best one.",
    promptSnippet: "git_history: find past commits about a topic",
    promptGuidelines: [
      "Use git_history before fixing a bug or adding a feature in an existing repository, to find a similar past change and follow its pattern.",
    ],
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords, e.g. 'discord escape plain text'" },
        since: { type: "string", description: "How far back, e.g. '6 months ago' (default 2 years)" },
        limit: { type: "integer", description: "Results, 1-30 (default 8)" },
      },
      required: ["query"],
    } as any,
    async execute(_id: string, params: any, signal: AbortSignal, _onUpdate: unknown, ctx: any) {
      const args = [...String(params.query).split(/\s+/).filter(Boolean), "-n", String(Math.min(30, Math.max(1, params.limit ?? 8)))];
      if (params.since) args.push("--since", String(params.since));
      args.push("--repo", ctx.cwd ?? process.cwd());
      const r = await pi.exec(BIN, args, { signal, timeout: 30000 });
      const text = (r.stdout || r.stderr || "No output.").trim();
      return { content: [{ type: "text", text }], details: {}, isError: r.code !== 0 };
    },
  } as any);
}
