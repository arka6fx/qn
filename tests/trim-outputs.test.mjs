// Trimming tool outputs when the context is nearly full, through the hook Pi calls.
import { test } from "node:test"
import assert from "node:assert/strict"

process.env.QN_TRIM = "1"
const trim = (await import("../config/pi/extensions/trim-outputs.ts")).default

const result = (id, size) => ({ role: "toolResult", toolCallId: id, content: [{ type: "text", text: "x".repeat(size) }] })
const said = { role: "assistant", content: [{ type: "text", text: "y".repeat(5000) }] }

function load(contextWindow) {
  let hook
  trim({ on: (_, f) => (hook = f) })
  return async (messages) => (await hook({ messages }, { model: { contextWindow } })).messages
}
const length = (m) => m.content[0].text.length

test("under budget, nothing changes", async () => {
  const messages = [result("a", 5000), result("b", 5000)]
  assert.deepEqual(await load(100000)(messages), messages)
})

test("over budget, the largest output goes first; words and the newest output stay", async () => {
  const run = load(10000) // 28,000 characters
  const out = await run([said, result("small", 3000), result("big", 20000), result("newest", 9000)])
  assert.equal(length(out[0]), 5000)
  assert.equal(length(out[1]), 3000)
  assert.ok(length(out[2]) < 1500 && out[2].content[0].text.includes("characters cut"))
  assert.equal(length(out[3]), 9000)
})

test("what was shortened stays shortened", async () => {
  const run = load(10000)
  const first = [result("big", 30000), result("next", 100)]
  const a = await run(first)
  const b = await run(first.slice(0, 1).concat(result("next", 100)))
  assert.equal(length(a[0]), length(b[0]))
})
