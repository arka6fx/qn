// The default time limit on the agent's shell commands, through the hooks Pi calls.
import { test } from "node:test"
import assert from "node:assert/strict"

async function load(value) {
  if (value === undefined) delete process.env.QN_CMD_TIMEOUT
  else process.env.QN_CMD_TIMEOUT = value
  const ext = (await import(`../config/pi/extensions/command-timeout.ts?${value}`)).default
  const hooks = {}
  ext({ on: (e, f) => (hooks[e] = f) })
  return hooks
}
const timedOut = (id, secs) => ({ toolName: "bash", toolCallId: id, isError: true, content: [{ type: "text", text: `partial output\n\nCommand timed out after ${secs} seconds` }] })

test("a command with no timeout gets the default, and is told why when it is stopped", async () => {
  const h = await load(undefined)
  const call = { toolName: "bash", toolCallId: "1", input: { command: "python3 -m unittest" } }
  await h.tool_call(call)
  assert.equal(call.input.timeout, 300)
  const out = await h.tool_result(timedOut("1", 300))
  assert.equal(out.content.length, 2)
  assert.match(out.content[1].text, /default limit of 300 seconds[\s\S]*infinite loop[\s\S]*larger "timeout"/)
})

test("a timeout the model chose is left alone, and so is its result", async () => {
  const h = await load("120")
  const call = { toolName: "bash", toolCallId: "2", input: { command: "make", timeout: 900 } }
  await h.tool_call(call)
  assert.equal(call.input.timeout, 900)
  assert.equal(await h.tool_result(timedOut("2", 900)), undefined)
})

test("QN_CMD_TIMEOUT sets the limit; other tools and other failures are untouched", async () => {
  const h = await load("45")
  const bash = { toolName: "bash", toolCallId: "3", input: { command: "false" } }
  const read = { toolName: "read", toolCallId: "4", input: { path: "a.txt" } }
  await h.tool_call(bash); await h.tool_call(read)
  assert.equal(bash.input.timeout, 45)
  assert.equal(read.input.timeout, undefined)
  assert.equal(await h.tool_result({ toolName: "bash", toolCallId: "3", isError: true, content: [{ type: "text", text: "exit code 1" }] }), undefined)
})

test("QN_CMD_TIMEOUT=0 turns it off", async () => {
  const h = await load("0")
  assert.equal(h.tool_call, undefined)
})
