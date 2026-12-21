// Registers the GGUF model that `qn` started on llama.cpp as the provider "local".
// qn sets these variables only when it started the server, so in cloud mode nothing is registered:
//   QN_LOCAL_URL   e.g. http://127.0.0.1:8791/v1
//   QN_LOCAL_ID    model id the server answers to (llama-server -a)
//   QN_LOCAL_NAME  display name (from the .gguf file name)
//   QN_CTX         context window in tokens
//   QN_REASONING   "0" for models without a thinking mode
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const baseUrl = process.env.QN_LOCAL_URL;
  if (!baseUrl) return;
  const ctx = Number(process.env.QN_CTX) || 32768;
  pi.registerProvider("local", {
    name: "Local (llama.cpp)",
    baseUrl,
    apiKey: "local",
    api: "openai-completions",
    models: [
      {
        id: process.env.QN_LOCAL_ID || "local",
        name: process.env.QN_LOCAL_NAME || "Local model",
        reasoning: process.env.QN_REASONING !== "0",
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: ctx,
        maxTokens: Math.min(8192, Math.floor(ctx / 4)),
      },
    ],
  });
}
