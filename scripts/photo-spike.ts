/**
 * Slice 25 spike: does the assistant's model read a photo at IMAGE_MAX_EDGE_PX? (spec §6.4, §11 row 25)
 *
 * Run by hand, never in `npm test` (it costs real, if small, money):
 *   npx tsx scripts/photo-spike.ts <dir>
 *
 * <dir> holds images (.jpg/.jpeg/.png), each with a same-named .txt listing the expected items, one
 * per line. Files named `handwritten-*` are GATED samples (they decide the legibility check); all
 * others are measured and reported only. Prints one `PASS|FAIL <check>: <detail>` line per check and
 * never prints the API key. The photos are household handwriting, so they live OUTSIDE the repo.
 *
 * It talks to OpenRouter through the `openai` SDK directly, not through the app adapter: the spike
 * must measure the model, and the wire shape it uses is exactly what the adapter will send.
 */
import { config } from "dotenv";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { basename, extname, join } from "node:path";
import OpenAI from "openai";
import sharp from "sharp";
import {
  AGENT_MODEL,
  AGENT_REASONING_EFFORT,
  IMAGE_MAX_EDGE_PX,
  MAX_OUTPUT_TOKENS,
  readAgentEnv,
} from "../src/lib/agent/config";
import { normalizeName } from "../src/lib/catalog/normalize";

// .env holds the key in the runner; a key already in the process environment wins (Next.js order).
config({ path: ".env", quiet: true });

// Prices measured in the Slice 23 spike (docs/agent/slice-23-spike.md), USD per token.
const PRICE_PROMPT = 0.042 / 1_000_000;
const PRICE_COMPLETION = 0.12 / 1_000_000;

const PROMPT_TEXT =
  "Lies alle Positionen auf dem Foto ab. Antworte nur mit den Positionen, eine pro Zeile, ohne Mengen.";
const EDGES = [1024, IMAGE_MAX_EDGE_PX, 2048];
const QUALITIES = [0.8, 0.65, 0.5];

let failed = false;
/** Prints one result line and remembers whether anything failed. */
function report(ok: boolean, check: string, detail: string) {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}: ${detail}`);
}

interface Sample {
  name: string;
  file: string;
  gated: boolean;
  expected: string[];
}

/** Downscales like the device will: orientation applied, longest edge <= edge, never enlarged, JPEG. */
async function toJpegDataUrl(file: string, edge: number, quality: number) {
  const buf = await sharp(file)
    .rotate()
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: Math.round(quality * 100) })
    .toBuffer();
  return { bytes: buf.length, dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}` };
}

async function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.log("FAIL setup: pass the sample directory");
    process.exit(1);
  }
  const env = readAgentEnv();
  if (!env) {
    console.log("FAIL setup: OPENROUTER_APP_API_KEY is not set");
    process.exit(1);
  }
  console.log(`model ${AGENT_MODEL}, reasoning ${AGENT_REASONING_EFFORT}, max_tokens ${MAX_OUTPUT_TOKENS}`);

  const samples: Sample[] = readdirSync(dir)
    .filter((f) => [".jpg", ".jpeg", ".png"].includes(extname(f).toLowerCase()))
    .map((f) => ({ name: f, stem: basename(f, extname(f)) }))
    .filter((s) => existsSync(join(dir, `${s.stem}.txt`)))
    .map((s) => ({
      name: s.name,
      file: join(dir, s.name),
      gated: s.stem.startsWith("handwritten-"),
      expected: readFileSync(join(dir, `${s.stem}.txt`), "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    }));
  console.log(`samples: ${samples.map((s) => `${s.name}${s.gated ? "*" : ""}`).join(", ")} (* = gated)`);

  const client = new OpenAI({
    apiKey: env.apiKey,
    baseURL: "https://openrouter.ai/api/v1",
    timeout: 120_000,
    maxRetries: 0,
  });
  // OpenRouter-only fields are spread in (the SDK type does not know them).
  const extra = { provider: { data_collection: "deny" as const }, reasoning: { effort: AGENT_REASONING_EFFORT } };
  type Params = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming;

  // (a) The model still lists image input.
  const models = (await (await fetch("https://openrouter.ai/api/v1/models")).json()) as {
    data: { id: string; architecture?: { input_modalities?: string[] } }[];
  };
  const entry = models.data.find((m) => m.id === AGENT_MODEL);
  report(
    Boolean(entry?.architecture?.input_modalities?.includes("image")),
    "a image input",
    entry ? `input ${entry.architecture?.input_modalities?.join("+")}` : "model not listed",
  );

  // Text-only baseline for (c): same text, no image.
  const base = await client.chat.completions.create({
    model: AGENT_MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    messages: [{ role: "user", content: PROMPT_TEXT }],
    ...extra,
  } as Params);
  const basePrompt = base.usage?.prompt_tokens ?? 0;

  // (b) Legibility per sample and edge.
  const gatedByEdge = new Map<number, { recalls: number[]; min: number }>();
  const at1500: { name: string; tokens: number; cost: number }[] = [];
  for (const edge of EDGES) {
    for (const s of samples) {
      const img = await toJpegDataUrl(s.file, edge, 0.8);
      const t0 = Date.now();
      const res = await client.chat.completions.create({
        model: AGENT_MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT_TEXT },
              { type: "image_url", image_url: { url: img.dataUrl } },
            ],
          },
        ],
        ...extra,
      } as Params);
      const latency = Date.now() - t0;
      const answer = normalizeName(res.choices[0]?.message?.content ?? "");
      const missed = s.expected.filter((e) => !answer.includes(normalizeName(e)));
      const recall = (s.expected.length - missed.length) / s.expected.length;
      const pt = res.usage?.prompt_tokens ?? 0;
      const ct = res.usage?.completion_tokens ?? 0;
      console.log(
        `  ${s.name} @${edge}: recall ${recall.toFixed(2)} (${s.expected.length - missed.length}/${s.expected.length}), missed [${missed.join(", ")}], prompt ${pt}, completion ${ct}, ${latency} ms, jpeg ${img.bytes} B, dataUrl ${img.dataUrl.length} chars${s.gated ? "" : " (not gated)"}`,
      );
      if (s.gated) {
        const agg = gatedByEdge.get(edge) ?? { recalls: [], min: 1 };
        agg.recalls.push(recall);
        agg.min = Math.min(agg.min, recall);
        gatedByEdge.set(edge, agg);
      }
      if (edge === IMAGE_MAX_EDGE_PX) {
        at1500.push({ name: s.name, tokens: pt - basePrompt, cost: pt * PRICE_PROMPT + ct * PRICE_COMPLETION });
      }
    }
    const agg = gatedByEdge.get(edge);
    if (agg) {
      const mean = agg.recalls.reduce((a, b) => a + b, 0) / agg.recalls.length;
      const ok = mean >= 0.9 && agg.min >= 0.8;
      // Only the verdict at IMAGE_MAX_EDGE_PX gates; the other edges are informational.
      if (edge === IMAGE_MAX_EDGE_PX) {
        report(ok, `b legibility @${edge}`, `mean recall ${mean.toFixed(2)}, min ${agg.min.toFixed(2)} over handwritten samples`);
      } else {
        console.log(`${ok ? "PASS" : "FAIL"} (info) b legibility @${edge}: mean recall ${mean.toFixed(2)}, min ${agg.min.toFixed(2)}`);
      }
    }
  }

  // (c) Image tokens at 1500.
  report(
    true,
    `c image tokens @${IMAGE_MAX_EDGE_PX}`,
    at1500.map((t) => `${t.name}: ${t.tokens} image tokens, turn cost $${t.cost.toFixed(6)}`).join("; ") +
      ` (text-only baseline ${basePrompt} prompt tokens)`,
  );

  // (d) Image + tools over two rounds: the image goes out again in round 2, as runTurn does.
  const img = await toJpegDataUrl(samples[0].file, IMAGE_MAX_EDGE_PX, 0.8);
  const userMsg = {
    role: "user" as const,
    content: [
      {
        type: "text" as const,
        text: "Lies die Positionen auf dem Foto und prüfe mit dem Tool search_catalog, ob die erste Position schon im Katalog ist.",
      },
      { type: "image_url" as const, image_url: { url: img.dataUrl } },
    ],
  };
  const tools = [
    {
      type: "function" as const,
      function: {
        name: "search_catalog",
        description: "Searches the project's article catalog by name.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
      },
    },
  ];
  const r1 = await client.chat.completions.create({
    model: AGENT_MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    tools,
    messages: [userMsg],
    ...extra,
  } as Params);
  const call = r1.choices[0]?.message?.tool_calls?.[0];
  if (!call || call.type !== "function") {
    report(false, "d image + tools", `round 1 made no tool call; text: ${r1.choices[0]?.message?.content?.slice(0, 80)}`);
  } else {
    const r2 = await client.chat.completions.create({
      model: AGENT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      tools,
      messages: [
        userMsg,
        { role: "assistant", content: r1.choices[0].message.content, tool_calls: r1.choices[0].message.tool_calls },
        { role: "tool", tool_call_id: call.id, content: JSON.stringify({ items: [] }) },
      ],
      ...extra,
    } as Params);
    const text = r2.choices[0]?.message?.content;
    report(
      Boolean(text?.trim()),
      "d image + tools",
      `round 1 ${call.function.name}(${call.function.arguments}); round 2 answered ${text?.length ?? 0} chars, prompt ${r2.usage?.prompt_tokens} tokens`,
    );
  }

  // (e) Data-URL size at 1500 per quality.
  for (const q of QUALITIES) {
    let max = 0;
    let who = "";
    for (const s of samples) {
      const { dataUrl } = await toJpegDataUrl(s.file, IMAGE_MAX_EDGE_PX, q);
      if (dataUrl.length > max) {
        max = dataUrl.length;
        who = s.name;
      }
    }
    report(true, `e size @${IMAGE_MAX_EDGE_PX} q${q}`, `largest data URL ${max} chars (${who})`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  // Class and message only: an SDK error dump could contain request headers.
  console.log(`FAIL unexpected: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  process.exit(1);
});
