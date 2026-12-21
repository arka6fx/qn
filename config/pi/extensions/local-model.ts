// Local models, with no setup:
// 1. The GGUF that `qn` started on llama.cpp, as provider "local". qn sets these only when it
//    started the server: QN_LOCAL_URL, QN_LOCAL_ID, QN_LOCAL_NAME, QN_CTX, QN_REASONING ("0" = no thinking).
// 2. Any local server already running on its usual port, found at startup:
//    Ollama (11434) as "ollama", LM Studio (1234) as "lmstudio", a llama.cpp router (9931) as "llama".
//    Set QN_DISCOVER=0 to skip. A provider with the same name in models.json wins.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SERVERS = [
  { id: "ollama", name: "Ollama", url: "http://127.0.0.1:11434/v1", key: "ollama" },
  { id: "lmstudio", name: "LM Studio", url: "http://127.0.0.1:1234/v1", key: "lmstudio" },
  { id: "llama", name: "llama.cpp router", url: "http://127.0.0.1:9931/v1", key: "local" },
];
const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function model(id: string, name: string, ctx: number, reasoning: boolean) {
  return { id, name, reasoning, input: ["text"] as const, cost: FREE, contextWindow: ctx, maxTokens: Math.min(8192, Math.floor(ctx / 4)) };
}

async function listModels(url: string): Promise<string[]> {
  try {
    const res = await fetch(`${url}/models`, { signal: AbortSignal.timeout(400) });
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    return (body.data ?? []).map((m) => m.id ?? "").filter((id) => id && !/embed/i.test(id));
  } catch {
    return [];
  }
}

export default async function (pi: ExtensionAPI) {
  const baseUrl = process.env.QN_LOCAL_URL;
  if (baseUrl) {
    const ctx = Number(process.env.QN_CTX) || 32768;
    pi.registerProvider("local", {
      name: "Local (llama.cpp, started by qn)",
      baseUrl,
      apiKey: "local",
      api: "openai-completions",
      models: [model(process.env.QN_LOCAL_ID || "local", process.env.QN_LOCAL_NAME || "Local model", ctx, process.env.QN_REASONING !== "0")],
    });
  }
  if (process.env.QN_DISCOVER === "0") return;
  const found = await Promise.all(SERVERS.map(async (s) => ({ s, ids: await listModels(s.url) })));
  for (const { s, ids } of found) {
    if (!ids.length) continue;
    pi.registerProvider(s.id, {
      name: s.name,
      baseUrl: s.url,
      apiKey: s.key,
      api: "openai-completions",
      models: ids.map((id) => model(id, id, 32768, false)),
    });
  }
}
