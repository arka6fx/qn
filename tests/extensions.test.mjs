// /undo checkpoints and the /green loop, driven through the hooks Pi calls.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

process.env.HOME = mkdtempSync(join(tmpdir(), "qn-ext-"))
const checkpoints = (await import("../config/pi/extensions/checkpoints.ts")).default
const reflexion = (await import("../config/pi/extensions/reflexion.ts")).default

function load(ext, extra = {}) {
  const hooks = {}, commands = {}, said = []
  ext({ on: (e, f) => (hooks[e] = f), registerCommand: (n, c) => (commands[n] = c.handler), sendUserMessage: (m) => said.push(m), ...extra })
  const notes = []
  const cwd = mkdtempSync(join(tmpdir(), "qn-work-"))
  const ctx = { cwd, hasUI: false, ui: { notify: (m) => notes.push(m) } }
  return { hooks, commands, said, notes, ctx, cwd }
}

async function call(t, id, path, { isError = false, after = () => {} } = {}) {
  await t.hooks.tool_call({ toolName: "write", toolCallId: id, input: { path } }, t.ctx)
  after()
  await t.hooks.tool_result?.({ toolName: "write", toolCallId: id, isError }, t.ctx)
}

test("/undo restores a changed file and removes a new one", async () => {
  const t = load(checkpoints)
  const old = join(t.cwd, "a.txt"), fresh = join(t.cwd, "b.txt")
  writeFileSync(old, "before")
  await t.hooks.before_agent_start({ prompt: "change things" })
  await call(t, "1", "a.txt", { after: () => writeFileSync(old, "after") })
  await call(t, "2", "b.txt", { after: () => writeFileSync(fresh, "new") })
  await t.commands.undo("", t.ctx)
  assert.equal(readFileSync(old, "utf8"), "before")
  assert.equal(existsSync(fresh), false)
})

test("a blocked or failed edit leaves nothing to undo", async () => {
  const t = load(checkpoints)
  const file = join(t.cwd, "a.txt")
  writeFileSync(file, "before")
  await t.hooks.before_agent_start({ prompt: "edit" })
  await call(t, "1", "a.txt", { isError: true })
  writeFileSync(file, "my own change")
  await t.commands.undo("", t.ctx)
  assert.equal(readFileSync(file, "utf8"), "my own change")
})

for (const stopReason of ["aborted", "error"])
  test(`/green stops when the reply was ${stopReason}`, async () => {
    let runs = 0
    const t = load(reflexion, { exec: async () => (runs++, { code: 1, stdout: "fail", stderr: "" }) })
    await t.commands.green("run-tests", t.ctx)
    await t.hooks.agent_end({ messages: [{ role: "assistant", stopReason, content: [] }] }, t.ctx)
    assert.equal(runs, 1)
    assert.equal(t.said.length, 1)
    assert.match(t.notes.at(-1), /stopped/)
  })

test("/green reruns after a finished reply and keeps the lesson once tests pass", async () => {
  const results = [{ code: 1 }, { code: 1 }, { code: 0 }]
  const t = load(reflexion, { exec: async () => ({ stdout: "", stderr: "", ...results.shift() }) })
  const reply = (text) => ({ messages: [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text }] }] })
  await t.commands.green("run-tests", t.ctx)
  await t.hooks.agent_end(reply("Reflection: wrong sign."), t.ctx)
  assert.match(t.said[1], /attempt 2 of 4[\s\S]*wrong sign/)
  await t.hooks.agent_end(reply("Lesson: check signs."), t.ctx)
  await t.commands.lessons("", t.ctx)
  assert.equal(t.notes.at(-1), "- check signs.")
})
