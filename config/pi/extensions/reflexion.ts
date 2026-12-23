// Reflexion for coding (Shinn et al., "Reflexion: Language Agents with Verbal Reinforcement Learning",
// NeurIPS 2023). Instead of retrying blindly, the agent writes a short reflection on why its last
// attempt failed, and every later attempt sees those reflections. qn's own implementation:
//
//   /green <test command> [--tries N]   run the tests; on failure the agent reflects, fixes, and qn
//                                       reruns them, up to N attempts (default 4)
//   /lessons [clear]                    lessons kept for this folder
//
// When the tests pass after a failure, the last reflection is saved as a lesson for this folder
// (~/.local/state/qn/lessons/) and shown to the agent in later sessions there: memory across tasks.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.env.HOME ?? "", ".local/state/qn/lessons");
const lessonFile = (cwd: string) => join(DIR, cwd.replace(/[^A-Za-z0-9]+/g, "_").slice(-120) + ".md");
const readLessons = (cwd: string) =>
  existsSync(lessonFile(cwd)) ? readFileSync(lessonFile(cwd), "utf8").split("\n").filter((l) => l.startsWith("- ")) : [];

function tail(s: string, lines = 60, chars = 4000): string {
  const t = s.trim().split("\n").slice(-lines).join("\n");
  return t.length > chars ? "…" + t.slice(-chars) : t;
}

/** The last "<label>: ..." paragraph the agent wrote in this run, one line. */
function lastLabelled(messages: any[], label: string, max: number): string | undefined {
  const re = new RegExp(`${label}:\\s*([\\s\\S]+?)(?:\\n\\s*\\n|$)`, "i");
  for (const m of [...(messages ?? [])].reverse()) {
    if (m?.role !== "assistant") continue;
    const text = (m.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    const hit = re.exec(text);
    if (hit) return hit[1].replace(/\*\*/g, "").replace(/\s+/g, " ").trim().slice(0, max);
  }
  return undefined;
}

type Run = { cmd: string; cwd: string; attempt: number; max: number; reflections: string[]; lesson?: string; active: boolean };

export default function (pi: ExtensionAPI) {
  let run: Run | undefined;

  const test = async (r: Run) => {
    const res = await pi.exec("zsh", ["-lc", r.cmd], { cwd: r.cwd, timeout: 600000 });
    return { ok: res.code === 0, out: `${res.stdout ?? ""}\n${res.stderr ?? ""}`, code: res.code };
  };

  const ask = (r: Run, out: string, code: number) => {
    const past = r.reflections.length
      ? `\nYour reflections on earlier attempts (don't repeat what didn't work):\n${r.reflections.map((x, i) => `${i + 1}. ${x}`).join("\n")}\n`
      : "";
    pi.sendUserMessage(
      `\`${r.cmd}\` failed (exit ${code}), attempt ${r.attempt} of ${r.max}. Last lines:\n\`\`\`\n${tail(out)}\n\`\`\`\n${past}\n` +
        `First write one short paragraph that starts with "Reflection:": what the failure says, why the code (or your last attempt) is wrong, and what you will change. ` +
        `Then make the fix. Don't run \`${r.cmd}\` yourself: qn reruns it when you finish. ` +
        `End with one line that starts with "Lesson:": a general rule for this codebase that would have avoided the bug (not a description of this fix).`,
    );
  };

  pi.registerCommand("green", {
    description: "Run tests; on failure reflect, fix and rerun until they pass (Reflexion). /green <cmd> [--tries N]",
    handler: async (args: string, ctx: any) => {
      const m = /--tries\s+(\d+)/.exec(args ?? "");
      const cmd = (args ?? "").replace(/--tries\s+\d+/, "").trim();
      if (!cmd) return ctx.ui.notify("Usage: /green <test command> [--tries N], e.g. /green npm test", "warning");
      const r: Run = { cmd, cwd: ctx.cwd ?? process.cwd(), attempt: 1, max: Math.min(10, Number(m?.[1] ?? 4)), reflections: [], active: true };
      ctx.ui.notify(`Running ${cmd} …`, "info");
      const first = await test(r);
      if (first.ok) return ctx.ui.notify(`${cmd} already passes.`, "info");
      run = r;
      ask(r, first.out, first.code);
    },
  });

  pi.on("agent_end", async (event: any, ctx: any) => {
    const r = run;
    if (!r?.active) return;
    // Esc, or a model that failed to answer: stop here rather than rerun the tests and ask again.
    const last = [...(event.messages ?? [])].reverse().find((m: any) => m?.role === "assistant");
    if (last?.stopReason === "aborted" || last?.stopReason === "error") {
      run = undefined;
      ctx.ui?.notify?.(`/green stopped (${last.stopReason === "aborted" ? "interrupted" : "the model returned an error"}). Run it again to carry on.`, "warning");
      return;
    }
    const reflection = lastLabelled(event.messages, "Reflection", 400);
    if (reflection) r.reflections.push(reflection);
    r.lesson = lastLabelled(event.messages, "Lesson", 200) ?? r.lesson;
    const res = await test(r);
    if (res.ok) {
      run = undefined;
      const lesson = r.lesson ?? r.reflections.at(-1)?.slice(0, 200);
      if (lesson) {
        mkdirSync(DIR, { recursive: true });
        const lessons = [...readLessons(r.cwd), `- ${lesson}`].slice(-20);
        writeFileSync(lessonFile(r.cwd), lessons.join("\n") + "\n");
      }
      ctx.ui?.notify?.(`✔ ${r.cmd} passes after ${r.attempt} attempt${r.attempt > 1 ? "s" : ""}${lesson ? " (lesson saved, /lessons)" : ""}`, "info");
      return;
    }
    if (r.attempt >= r.max) {
      run = undefined;
      ctx.ui?.notify?.(`✖ ${r.cmd} still fails after ${r.max} attempts. Reflections:\n${r.reflections.join("\n")}`, "warning");
      return;
    }
    r.attempt++;
    ask(r, res.out, res.code);
  });

  pi.registerCommand("lessons", {
    description: "Show (or clear) the lessons qn keeps for this folder from fixed test failures",
    handler: async (args: string, ctx: any) => {
      const cwd = ctx.cwd ?? process.cwd();
      if ((args ?? "").trim() === "clear") {
        if (existsSync(lessonFile(cwd))) writeFileSync(lessonFile(cwd), "");
        return ctx.ui.notify("Lessons cleared for this folder.", "info");
      }
      const l = readLessons(cwd);
      ctx.ui.notify(l.length ? l.join("\n") : "No lessons yet. They come from /green runs that went from failing to passing.", "info");
    },
  });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const l = readLessons(ctx.cwd ?? process.cwd()).slice(-8);
    if (!l.length) return;
    return {
      systemPrompt: `${event.systemPrompt}\n\n<lessons>\nLessons from earlier work in this folder (reflections on test failures you fixed):\n${l.join("\n")}\n</lessons>`,
    };
  });
}
