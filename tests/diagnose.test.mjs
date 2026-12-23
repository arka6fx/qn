// One diagnosis and one retry after a failed command, through the hooks Pi calls.
import { test } from "node:test"
import assert from "node:assert/strict"

process.env.QN_DIAGNOSE = "1"
const diagnose = (await import("../config/pi/extensions/diagnose.ts")).default

function load(complete = async () => ({ stopReason: "stop", content: [{ type: "text", text: "wrong folder" }] })) {
  const hooks = {}, asked = []
  diagnose({ on: (e, f) => (hooks[e] = f) })
  const ctx = { model: {}, modelRegistry: { complete: (...a) => (asked.push(a), complete()) } }
  const fail = (output, extra = {}) => hooks.tool_result({ toolName: "bash", isError: true, input: { command: "make" }, content: [{ type: "text", text: output }], ...extra }, ctx)
  return { hooks, asked, fail }
}
const last = (r) => r.content.at(-1).text

test("the first failure gets a diagnosis, the second a stop, then nothing more", async () => {
  const t = load()
  const first = await t.fail("no rule")
  assert.match(last(first), /wrong folder[\s\S]*Try once more/)
  assert.match(t.asked[0][1].messages[0].content, /make[\s\S]*no rule/)
  assert.match(last(await t.fail("again")), /Do not retry/)
  assert.equal(await t.fail("third"), undefined)
  assert.equal(t.asked.length, 1)
  await t.hooks.before_agent_start()
  assert.match(last(await t.fail("new prompt")), /Diagnosis/)
})

test("successes and refusals are left alone", async () => {
  const t = load()
  assert.equal(await t.fail("fine", { isError: false }), undefined)
  assert.equal(await t.fail("Blocked by the permission rules: sudo ls"), undefined)
  assert.equal(t.asked.length, 0)
})

test("a diagnosis that fails changes nothing", async () => {
  const t = load(async () => { throw new Error("offline") })
  assert.equal(await t.fail("no rule"), undefined)
})
