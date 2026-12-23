// The permission gate: what runs without asking, what asks, and what is never allowed.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

process.env.HOME = mkdtempSync(join(tmpdir(), "qn-perm-")) // the decision log goes here
delete process.env.QN_MODE
const ext = await import("../config/pi/extensions/permissions.ts")

function gate() {
  let onTool
  ext.default({ registerCommand() {}, on: (_, f) => (onTool = f) })
  return onTool
}

// "runs" = no question; "asks" = a prompt was shown; "denied" = blocked without asking.
async function outcome(toolName, input, answer = "No") {
  let asked = false
  const res = await gate()({ toolName, input }, { hasUI: true, ui: { select: async () => ((asked = true), answer) } })
  return asked ? "asks" : res ? "denied" : "runs"
}

const table = [
  ["runs", ["ls -la", "git status", "git log --oneline -5", "git branch -a", "git remote -v", "find . -name '*.ts'", "rg foo src", "node --version", "date +%F", "cat .env.example", 'grep -rn "process.env" src']],
  ["asks", ["ls\nrm -rf build", "ls; rm x", "echo hi > f", "find . -delete", "find . -exec rm {} +", "env rm -rf build", "printenv", "./deploy.sh -v", "make version", "npm version", "git branch -D main", "git remote add x y", "git diff --output=x", "tree -o x", "rg --pre ./x foo", "date -s 12:00", "rm -rf build", "node script.js"]],
  ["denied", ["cat .env", "cat .env*", "cat .env.local", "cp .env /tmp/x", "cat ./config/.env.production", "sudo ls", "git push --force", "git reset --hard", "rm -rf ~"]],
]
for (const [want, commands] of table)
  for (const command of commands)
    test(`bash ${want}: ${JSON.stringify(command)}`, async () => assert.equal(await outcome("bash", { command }), want))

test("file tools never touch secrets files", async () => {
  for (const [name, input] of [
    ["read", { path: ".env" }],
    ["edit", { path: "a/.env.local" }],
    ["grep", { pattern: "KEY", path: ".env" }],
    ["grep", { pattern: "KEY", glob: "**/.env*" }],
    ["find", { pattern: ".env*" }],
    ["mcp__files__convert_to_markdown", { uri: "file:///x/.env" }],
  ])
    assert.equal(await outcome(name, input), "denied", `${name} ${JSON.stringify(input)}`)
  assert.equal(await outcome("read", { path: ".env.example" }), "runs")
})

test("edits ask; lookups run; browser and unknown MCP tools ask", async () => {
  assert.equal(await outcome("write", { path: "a.ts" }), "asks")
  assert.equal(await outcome("mcp__context7__query_docs", { q: "x" }), "runs")
  assert.equal(await outcome("mcp__codegraph__search_graph", {}), "runs")
  assert.equal(await outcome("mcp__codegraph__delete_project", {}), "asks")
  assert.equal(await outcome("mcp__browser__browser_click", {}), "asks")
  assert.equal(await outcome("mcp__mine__anything", {}), "asks")
})

test("with no one to ask, a risky call is blocked", async () => {
  const res = await gate()({ toolName: "bash", input: { command: "rm x" } }, { hasUI: false })
  assert.match(res.reason, /no one to ask/)
})

test('"don\'t ask again" covers the same command for the session', async () => {
  const onTool = gate()
  let asked = 0
  const ctx = { hasUI: true, ui: { select: async (_, options) => (asked++, options[1]) } }
  await onTool({ toolName: "bash", input: { command: "touch a" } }, ctx)
  await onTool({ toolName: "bash", input: { command: "touch b" } }, ctx)
  assert.equal(asked, 1)
})
