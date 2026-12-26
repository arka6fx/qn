// The bench runner with a stand-in for qn: no model. A failed run is kept with its transcript and timings.
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = new URL("..", import.meta.url).pathname

// A stand-in agent: reads the prompt, runs one tool call, then finishes, stalls or does the task.
const standIn = `#!/usr/bin/env python3
import json, sys, time
prompt = json.loads(sys.stdin.readline())["message"]
open("args.txt", "w").write(" ".join(sys.argv[1:]))
def say(**e): print(json.dumps(e), flush=True)
say(type="agent_start")
say(type="message_update", delta="thinking")
say(type="tool_execution_start", toolCallId="1", toolName="bash", args={"command": "ls -la"})
time.sleep(0.2)
say(type="tool_execution_end", toolCallId="1", toolName="bash", isError=False)
if "early" in prompt: open("done.txt", "w").write("ok")
if "stall" in prompt:
    say(type="tool_execution_start", toolCallId="2", toolName="bash", args={"command": "sleep 999"})
    time.sleep(60)
if "solve" in prompt: open("done.txt", "w").write("ok")
open("touched.txt", "w").write("agent was here")
say(type="agent_end")
`

function bench(prompt, ...flags) {
  const dir = mkdtempSync(join(tmpdir(), "qn-bench-test-"))
  const qn = join(dir, "qn"), task = join(dir, "task.json"), keep = join(dir, "kept")
  writeFileSync(qn, standIn); chmodSync(qn, 0o755)
  writeFileSync(task, JSON.stringify({ name: "demo", setup: "echo start > start.txt", prompt, check: "echo checking; test -f done.txt" }))
  const out = execFileSync("python3", ["-I", join(root, "bench/run.py"), "-k", "1", "--timeout", "3", "--keep-dir", keep, ...flags, task],
    { env: { ...process.env, QN_BENCH_QN: qn }, encoding: "utf8" })
  const kept = existsSync(keep) ? readdirSync(keep).map((d) => join(keep, d)) : []
  return { out, kept, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test("a run that passes is not kept", () => {
  const r = bench("solve it")
  assert.match(r.out, /demo run 1\/1: PASS in .* 1 tool calls/)
  assert.equal(r.kept.length, 0)
  r.done()
})

test("a run that fails is kept: folder, transcript, timings and the check's output", () => {
  const r = bench("do nothing useful")
  assert.match(r.out, /demo run 1\/1: FAIL in/)
  assert.match(r.out, /kept in .*demo-run1-/)
  assert.equal(r.kept.length, 1)
  const read = (f) => readFileSync(join(r.kept[0], f), "utf8")
  assert.equal(read("work/touched.txt"), "agent was here")
  assert.equal(read("work/start.txt"), "start\n")
  const events = read("transcript.jsonl").trim().split("\n").map((l) => JSON.parse(l))
  assert.deepEqual(events.map((e) => e.type), ["agent_start", "tool_execution_start", "tool_execution_end", "agent_end"])
  assert.ok(events.every((e) => typeof e.t === "number"))
  const steps = read("steps.log")
  assert.match(steps, /bash +0\.\ds +ok +\{"command": "ls -la"\}/)
  assert.match(steps, /finished after .* 1 tool calls, last event: agent_end/)
  assert.match(read("check.txt"), /^exit 1\nchecking/)
  r.done()
})

test("a run that times out says which tool call was still running", () => {
  const r = bench("stall please")
  assert.match(r.out, /FAIL \(timed out\)/)
  const steps = readFileSync(join(r.kept[0], "steps.log"), "utf8")
  assert.match(steps, /bash +\d\.\ds +running \{"command": "sleep 999"\}/)
  assert.match(steps, /timed out after .* 2 tool calls, last event: tool_execution_start/)
  r.done()
})

test("--keep none keeps nothing, --keep all keeps a pass", () => {
  const none = bench("do nothing useful", "--keep", "none")
  assert.equal(none.kept.length, 0); none.done()
  const all = bench("solve it", "--keep", "all")
  assert.equal(all.kept.length, 1); all.done()
})

test("--qn passes extra flags to qn, before the rpc ones", () => {
  const r = bench("do nothing useful", "--qn=--fast --think 512")
  assert.equal(readFileSync(join(r.kept[0], "work/args.txt"), "utf8"), "-y --fast --think 512 --mode rpc --no-session")
  r.done()
  const one = bench("do nothing useful", "--qn=--fast")
  assert.equal(readFileSync(join(one.kept[0], "work/args.txt"), "utf8"), "-y --fast --mode rpc --no-session")
  one.done()
})

test("a run that runs out of time fails even when the check would pass", () => {
  const r = bench("early fix, then stall")
  assert.match(r.out, /demo run 1\/1: FAIL \(timed out\)/)
  assert.match(r.out, /demo +0\/1/)
  assert.match(readFileSync(join(r.kept[0], "check.txt"), "utf8"), /^exit 0/)
  r.done()
})
