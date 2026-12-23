// The repeated-call stop, through the hooks Pi calls.
import { test } from "node:test"
import assert from "node:assert/strict"

delete process.env.QN_REPEAT_GUARD
const guard = (await import("../config/pi/extensions/loop-guard.ts")).default

test("the same call twice in a row is stopped, and the third ends the reply", async () => {
  const hooks = {}
  guard({ on: (e, f) => (hooks[e] = f) })
  const call = (command) => hooks.tool_call({ toolName: "bash", input: { command } })
  assert.equal(await call("npm test"), undefined)
  assert.equal((await call("npm test")).terminate, false)
  assert.equal((await call("npm test")).terminate, true)
  assert.equal(await call("ls"), undefined)
  assert.equal(await call("npm test"), undefined, "allowed again after something else")
  await hooks.before_agent_start()
  assert.equal(await call("npm test"), undefined, "a new prompt starts fresh")
})
