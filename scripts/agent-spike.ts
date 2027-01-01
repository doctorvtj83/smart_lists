/**
 * Slice 23 spike: checks the assistant's model against the real OpenRouter API (spec §12).
 *
 * Run by hand, never in `npm test` (it costs real, if tiny, money):
 *   npx tsx scripts/agent-spike.ts
 *
 * It prints one line per check, `PASS|FAIL <check>: <detail>`, and never prints the key. Re-run it
 * whenever AGENT_MODEL in src/lib/agent/config.ts changes: the checks are exactly the capabilities
 * the assistant depends on (tool calling, image input, prompt caching, the no-training routing).
 */
import { config } from "dotenv";
import { AGENT_MODEL, AGENT_REASONING_EFFORT, MAX_OUTPUT_TOKENS, readAgentEnv } from "../src/lib/agent/config";
import { createOpenRouterLlm } from "../src/lib/agent/llm/openrouter";
import type { ChatMessage, LlmRequest } from "../src/lib/agent/llm/types";

// .env holds the key in the runner (written by devspace-env-files). Without override, a key that is
// already in the process environment wins — the same precedence Next.js applies.
config({ path: ".env", quiet: true });

/** Prints one result line and remembers whether anything failed. */
let failed = false;
function report(ok: boolean, check: string, detail: string) {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}: ${detail}`);
}

async function main() {
  const env = readAgentEnv();
  if (!env) {
    console.log("FAIL setup: OPENROUTER_APP_API_KEY is not set");
    process.exit(1);
  }
  const llm = createOpenRouterLlm(env);
  console.log(`model ${AGENT_MODEL}, reasoning ${AGENT_REASONING_EFFORT}, max_tokens ${MAX_OUTPUT_TOKENS}`);

  // (a) The model list is public: does the model exist, call tools and accept images?
  const models = (await (await fetch("https://openrouter.ai/api/v1/models")).json()) as {
    data: { id: string; context_length: number; supported_parameters?: string[]; architecture?: { input_modalities?: string[] } }[];
  };
  const entry = models.data.find((m) => m.id === AGENT_MODEL);
  report(
    Boolean(entry?.supported_parameters?.includes("tools") && entry.architecture?.input_modalities?.includes("image")),
    "a capabilities",
    entry
      ? `context ${entry.context_length}, input ${entry.architecture?.input_modalities?.join("+")}, tools ${entry.supported_parameters?.includes("tools")}, parallel_tool_calls ${entry.supported_parameters?.includes("parallel_tool_calls")}`
      : "model not listed",
  );

  // (b) A full tool round trip through our adapter.
  const tools = [
    { name: "get_time", description: "Returns the current time. Call it when asked for the time.",
      parameters: { type: "object", properties: {}, additionalProperties: false } },
  ];
  const messages: ChatMessage[] = [{ role: "user", content: "Wie spät ist es? Nutze das Tool." }];
  const base: Omit<LlmRequest, "messages"> = { system: "Du bist ein Testassistent.", tools, maxTokens: MAX_OUTPUT_TOKENS };
  const round1 = await llm.complete({ ...base, messages });
  const call = round1.toolCalls[0];
  if (!call) {
    report(false, "b tool round trip", `no tool call; text: ${round1.text?.slice(0, 80)}`);
  } else {
    messages.push({ role: "assistant", content: round1.text, toolCalls: round1.toolCalls });
    messages.push({ role: "tool", toolCallId: call.id, content: JSON.stringify({ time: "14:05" }) });
    const round2 = await llm.complete({ ...base, messages });
    report(Boolean(round2.text?.includes("14")), "b tool round trip", `call ${call.name}(${call.arguments}) → "${round2.text?.slice(0, 80)}"`);
  }

  // (c) Caching: two identical calls with a long, stable system prompt. ~1 100+ tokens of filler.
  const longSystem = "Du hilfst bei Einkaufslisten. " + Array.from({ length: 220 }, (_, i) => `Regel ${i}: antworte knapp und freundlich.`).join(" ");
  const cacheRequest: LlmRequest = { system: longSystem, messages: [{ role: "user", content: "Sag nur: ok" }], tools: [], maxTokens: MAX_OUTPUT_TOKENS };
  // Mistral's cache is implicit and best-effort (measured 2026-12-31: roughly every other repeat
  // hits, likely because requests land on different backend replicas). So the check makes up to five
  // identical calls and passes on the first hit after the first call, printing every usage so the hit rate stays visible.
  const usages: string[] = [];
  let hit = false;
  for (let attempt = 0; attempt < 5 && !hit; attempt++) {
    const answer = await llm.complete(cacheRequest);
    usages.push(JSON.stringify(answer.usage));
    hit = attempt > 0 && answer.usage.cachedTokens > 0;
    // A short pause gives the provider time to write the cache entry.
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  report(hit, "c caching", usages.join(", "));

  // (d) The no-training routing parameter is accepted; read which provider served the request.
  // A raw call, because the adapter (rightly) does not expose the routed provider.
  const raw = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${env.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: AGENT_MODEL, messages: [{ role: "user", content: "Sag nur: ok" }], max_tokens: MAX_OUTPUT_TOKENS, provider: { data_collection: "deny" } }),
  });
  const rawBody = (await raw.json()) as { provider?: string; error?: { message?: string } };
  report(raw.ok, "d data_collection deny", raw.ok ? `routed to ${rawBody.provider ?? "(not reported)"}` : `HTTP ${raw.status}: ${rawBody.error?.message}`);

  // (e) A realistic German question at our output limit and reasoning setting.
  const german = await llm.complete({
    system: "Du bist der Assistent einer Einkaufslisten-App. Antworte auf Deutsch, in schlichtem Text.",
    messages: [{ role: "user", content: "Was sollte man für ein Frühstück für vier Personen einkaufen?" }],
    tools: [], maxTokens: MAX_OUTPUT_TOKENS,
  });
  report(Boolean(german.text?.trim()), "e German answer", `${german.usage.completionTokens} completion tokens, ${german.text?.length ?? 0} chars: "${german.text?.slice(0, 80).replace(/\n/g, " ")}…"`);

  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  // Print only the class and message, never a request dump (it would contain the key header).
  console.log(`FAIL unexpected: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  if (error instanceof Error && error.cause instanceof Error) console.log(`  cause: ${error.cause.name}: ${error.cause.message}`);
  process.exit(1);
});
