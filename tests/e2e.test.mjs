// The main flows end to end: the launcher, the real Pi agent and qn's extensions, with a scripted
// stand-in for the model. Needs Pi (./install.sh); skipped without it. Set QN_E2E_PI to use another.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, symlinkSync, cpSync } from "node:fs"
import { createServer } from "node:http"
import { homedir, tmpdir } from "node:os"
import { join, resolve, dirname } from "node:path"

const root = resolve(import.meta.dirname, "..")
const pi = process.env.QN_E2E_PI || join(homedir(), ".local/share/qn/pi/node_modules/.bin/pi")
const skip = !existsSync(pi) && "Pi is not installed"
const built = join(root, "target/release/qn")
const qn = existsSync(built) ? built : join(root, "bin/qn")

/** An OpenAI-style model that asks for each tool call in turn, then answers "done". */
async function model(calls, { fail = false } = {}) {
  const diagnosis = "made-up diagnosis"
  const seen = []
  const server = createServer((req, res) => {
    let body = ""
    req.on("data", (d) => (body += d))
    req.on("end", () => {
      if (!req.url.endsWith("/chat/completions")) return res.writeHead(404).end()
      if (fail) return res.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"the model broke"}}')
      const messages = JSON.parse(body).messages
      seen.push(body)
      const asked = body.includes("You diagnose a failed step")
      const call = !asked && calls[messages.filter((m) => m.role === "tool").length]
      const delta = call
        ? { tool_calls: [{ index: 0, id: `call_${seen.length}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
        : { content: asked ? diagnosis : "done" }
      res.writeHead(200, { "content-type": "text/event-stream" })
      const chunk = (choice) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, ...choice }] })}\n\n`)
      chunk({ delta: { role: "assistant", ...delta }, finish_reason: null })
      chunk({ delta: {}, finish_reason: call ? "tool_calls" : "stop" })
      res.end("data: [DONE]\n\n")
    })
  }).listen(0, "127.0.0.1")
  await new Promise((r) => server.once("listening", r))
  return { server, seen, url: `http://127.0.0.1:${server.address().port}/v1` }
}

async function run(calls, args, options, extraEnv = {}) {
  const m = await model(calls, options)
  const home = mkdtempSync(join(tmpdir(), "qn-e2e-")), work = join(home, "work"), agent = join(home, ".pi/agent")
  for (const d of [work, agent, join(home, ".local/share/qn")]) mkdirSync(d, { recursive: true })
  symlinkSync(resolve(dirname(pi), "../.."), join(home, ".local/share/qn/pi"))
  cpSync(join(root, "config/pi/extensions"), join(agent, "extensions"), { recursive: true })
  writeFileSync(join(agent, "models.json"), JSON.stringify({ providers: { fake: { baseUrl: m.url, api: "openai-completions", apiKey: "none", models: [{ id: "m" }] } } }))
  writeFileSync(join(work, ".env"), "TOKEN=made-up-value-123\n")
  const env = { HOME: home, PATH: process.env.PATH, QN_DISCOVER: "0", QN_RTK: "0", ...extraEnv }
  const child = spawn(qn, ["-m", "fake/m", ...args], { cwd: work, env, stdio: ["ignore", "pipe", "pipe"], timeout: 60000, killSignal: "SIGKILL" })
  let out = "", err = ""
  child.stdout.on("data", (d) => (out += d))
  child.stderr.on("data", (d) => (err += d))
  const code = await new Promise((r) => child.on("close", r))
  m.server.close()
  return { code, out, err, work, sent: m.seen.join("\n") }
}

const opts = { skip, timeout: 90000 }
const write = ["write", { path: "hello.txt", content: "hi\n" }]

test("one-shot: prints the model's answer", opts, async () => {
  const r = await run([], ["say done"])
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /done/)
})

test("-y: an edit is made", opts, async () => {
  const r = await run([write], ["-y", "make hello.txt"])
  assert.equal(r.code, 0, r.err)
  assert.equal(readFileSync(join(r.work, "hello.txt"), "utf8"), "hi\n")
})

test("without -y: an edit is refused", opts, async () => {
  const r = await run([write], ["make hello.txt"])
  assert.equal(existsSync(join(r.work, "hello.txt")), false)
  assert.match(r.sent, /needs approval/)
})

test("without -y: a second command line cannot slip past", opts, async () => {
  const r = await run([["bash", { command: "ls\ntouch slipped" }]], ["list files"])
  assert.equal(existsSync(join(r.work, "slipped")), false)
  assert.match(r.sent, /needs approval/)
})

test("even with -y, a secrets file never reaches the model", opts, async () => {
  const r = await run([["read", { path: ".env" }], ["bash", { command: "cat .env" }]], ["-y", "show me the env file"])
  assert.match(r.sent, /Blocked by the permission rules/)
  assert.doesNotMatch(r.sent, /made-up-value-123/)
})

test("a model that returns an error is reported", opts, async () => {
  const r = await run([], ["hello"], { fail: true })
  assert.match(r.out + r.err, /the model broke/)
  assert.notEqual(r.code, 0)
})

test("the same call twice in a row is not run again", opts, async () => {
  const add = ["bash", { command: "echo x >> count.txt" }]
  const r = await run([add, add], ["-y", "count"])
  assert.equal(readFileSync(join(r.work, "count.txt"), "utf8"), "x\n")
  assert.match(r.sent, /same call as the one just before/)
})

test("a command that never ends is stopped at the limit, and the agent is told why", opts, async () => {
  const started = Date.now()
  const r = await run([["bash", { command: "echo started; sleep 40" }]], ["-y", "run it"], undefined, { QN_CMD_TIMEOUT: "2" })
  assert.equal(r.code, 0, r.err)
  assert.ok(Date.now() - started < 30000, "the command was not stopped")
  assert.match(r.sent, /Command timed out after 2 seconds/)
  assert.match(r.sent, /qn stopped this command at its default limit of 2 seconds/)
})

test("with QN_DIAGNOSE=1, a failed command reaches the agent with a diagnosis", opts, async () => {
  const r = await run([["bash", { command: "cat no-such-file" }]], ["-y", "read it"], undefined, { QN_DIAGNOSE: "1" })
  assert.equal(r.code, 0, r.err)
  assert.match(r.sent, /Diagnosis \(from a separate check\): made-up diagnosis/)
})
