/**
 * Slice 26 spike: can OpenRouter transcribe an iPhone recording (AAC in MP4) for path B?
 * (spec §11 row 26, §12; plan Task 1 Step 2)
 *
 * Run by hand, never in `npm test` (it costs real, if small, money):
 *   npx tsx scripts/voice-spike.ts [<audio-file> …]
 *
 * Without files it runs only the model listing (a) and the endpoint probe (b). Prints one
 * `PASS|FAIL <check>: <detail>` line per check and never prints the API key. The recordings are the
 * owner's voice, so they live OUTSIDE the repo.
 *
 * Like scripts/photo-spike.ts it talks to OpenRouter through the `openai` SDK directly, not through
 * an app adapter: the spike must measure the wire shape the route will send.
 */
import { config } from "dotenv";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import OpenAI from "openai";
import { readAgentEnv } from "../src/lib/agent/config";

// .env holds the key in the runner; a key already in the process environment wins (Next.js order).
config({ path: ".env", quiet: true });

const INSTRUCTION = "Transkribiere die Aufnahme wörtlich auf Deutsch. Antworte nur mit dem Text.";
// The container formats the plan asks to try for an iPhone .m4a (AAC in MP4).
const FORMATS = ["m4a", "aac", "mp4"];
// How many audio-capable models (cheapest first) check (c) tries.
const CANDIDATES = 2;
// Models the dedicated /audio/transcriptions endpoint accepts (found by probing during the spike;
// they are not in /models). Check (f) tries each with every file.
const ENDPOINT_MODELS = ["openai/gpt-4o-mini-transcribe", "openai/gpt-4o-transcribe", "openai/whisper-1"];

/**
 * Whether a listed model is a real-time candidate for (c): `:batch` variants answer asynchronously,
 * `~…-latest` aliases move under us, `:free` tiers have no data guarantees, and `openrouter/*` are
 * routers rather than models.
 */
function isRealtimeCandidate(id: string): boolean {
  return !id.includes(":") && !id.startsWith("~") && !id.startsWith("openrouter/");
}

let failed = false;
/** Prints one result line and remembers whether anything failed. */
function report(ok: boolean, check: string, detail: string) {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}: ${detail}`);
}

/** The subset of OpenRouter's /models entry this spike reads. */
interface ModelEntry {
  id: string;
  architecture?: { input_modalities?: string[] };
  pricing?: Record<string, string | undefined>;
}

/** USD per audio unit as OpenRouter reports it (`pricing.audio`, else `input_audio`), or +Infinity. */
function audioPrice(m: ModelEntry): number {
  const raw = m.pricing?.audio ?? m.pricing?.input_audio;
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
}

/** Whether a command exists in the runner (for the optional WAV control (e)). */
function hasCommand(cmd: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const files = process.argv.slice(2);
  const env = readAgentEnv();
  if (!env) {
    console.log("FAIL setup: OPENROUTER_APP_API_KEY is not set");
    process.exit(1);
  }
  const headers = { Authorization: `Bearer ${env.apiKey}` };

  // (a) Which models accept audio input, and what does audio cost?
  const models = (await (await fetch("https://openrouter.ai/api/v1/models")).json()) as { data: ModelEntry[] };
  const audio = models.data
    .filter((m) => m.architecture?.input_modalities?.includes("audio"))
    .sort((x, y) => audioPrice(x) - audioPrice(y));
  report(
    audio.length > 0,
    "a audio models",
    `${audio.length} models; cheapest: ` +
      audio
        .slice(0, 10)
        .map((m) => `${m.id} (audio ${m.pricing?.audio ?? m.pricing?.input_audio ?? "?"}, prompt ${m.pricing?.prompt ?? "?"}, completion ${m.pricing?.completion ?? "?"})`)
        .join("; "),
  );

  // (b) Is there an OpenAI-style transcription endpoint? Probed with an empty form: only the status
  // matters (404 = no such route; 400/401/422 = the route exists and rejected the empty request).
  const probe = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
    method: "POST",
    headers,
    body: new FormData(),
  });
  const probeBody = (await probe.text()).slice(0, 160).replace(/\s+/g, " ");
  report(true, "b /audio/transcriptions", `status ${probe.status} — ${probeBody}`);

  /**
   * One call to the dedicated endpoint (multipart, OpenAI shape). `provider` is sent as a JSON form
   * field; whether the endpoint honours it is not documented, so the doc must say so.
   */
  async function endpointTranscribe(model: string, data: Buffer, name: string, type: string) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(data)], { type }), name);
    form.append("model", model);
    form.append("language", "de");
    form.append("provider", JSON.stringify({ data_collection: "deny" }));
    const t0 = Date.now();
    const res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", { method: "POST", headers, body: form });
    const body = (await res.json().catch(() => ({}))) as { text?: string; usage?: unknown; error?: { message?: string } };
    const ms = Date.now() - t0;
    return {
      ok: res.ok && Boolean(body.text?.trim()),
      ms,
      detail: res.ok
        ? `${ms} ms, usage ${JSON.stringify(body.usage)} — «${body.text?.trim()}»`
        : `${ms} ms, status ${res.status} ${body.error?.message ?? ""}`,
    };
  }

  if (files.length === 0) {
    console.log("(no audio files given: checks c–e skipped)");
    process.exit(failed ? 1 : 0);
  }

  const client = new OpenAI({ apiKey: env.apiKey, baseURL: "https://openrouter.ai/api/v1", timeout: 60_000, maxRetries: 0 });
  type Params = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming;

  /** One transcription call; returns text, latency and usage, or the error class + message. */
  async function transcribe(model: string, data: Buffer, format: string, deny: boolean) {
    const t0 = Date.now();
    try {
      const res = await client.chat.completions.create({
        model,
        max_tokens: 1_000,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: INSTRUCTION },
              // The SDK types `format` as "wav" | "mp3"; OpenRouter accepts more, hence the cast.
              { type: "input_audio", input_audio: { data: data.toString("base64"), format: format as "wav" } },
            ],
          },
        ],
        // OpenRouter-only field, spread in because the SDK type does not know it.
        ...(deny ? { provider: { data_collection: "deny" as const } } : {}),
      } as Params);
      const u = res.usage as (OpenAI.CompletionUsage & { cost?: number; prompt_tokens_details?: { audio_tokens?: number } }) | undefined;
      return {
        ok: Boolean(res.choices[0]?.message?.content?.trim()),
        detail: `${Date.now() - t0} ms, prompt ${u?.prompt_tokens} (audio ${u?.prompt_tokens_details?.audio_tokens ?? "?"}), completion ${u?.completion_tokens}, cost ${u?.cost ?? "?"} — «${res.choices[0]?.message?.content?.trim()}»`,
        ms: Date.now() - t0,
      };
    } catch (error) {
      // Class and message only: an SDK error dump could contain request headers.
      return { ok: false, detail: `${Date.now() - t0} ms, ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`, ms: Infinity };
    }
  }

  const candidates = audio.filter((m) => isRealtimeCandidate(m.id)).slice(0, CANDIDATES).map((m) => m.id);
  let best: { model: string; format: string; ms: number } | null = null;

  for (const file of files) {
    const data = readFileSync(file);
    console.log(`file ${basename(file)}: ${data.length} bytes`);

    // (c) Every candidate × every container format, without the privacy flag.
    for (const model of candidates) {
      for (const format of FORMATS) {
        const r = await transcribe(model, data, format, false);
        report(r.ok, `c ${model} format=${format}`, r.detail);
        if (r.ok && (!best || r.ms < best.ms)) best = { model, format, ms: r.ms };
      }
    }

    // (d) The best combination again with data_collection: deny, as the route must send it.
    if (best) {
      const r = await transcribe(best.model, data, best.format, true);
      report(r.ok, `d ${best.model} format=${best.format} data_collection=deny`, r.detail);
    } else {
      report(false, "d data_collection=deny", "no working combination from (c)");
    }

    // (f) The dedicated transcription endpoint with the same file, as the iPhone delivers it.
    const type = [".m4a", ".mp4"].includes(extname(file).toLowerCase()) ? "audio/mp4" : "application/octet-stream";
    for (const model of ENDPOINT_MODELS) {
      const r = await endpointTranscribe(model, data, basename(file), type);
      report(r.ok, `f endpoint ${model}`, r.detail);
    }

    // (e) Control: the same audio as 16 kHz mono WAV, if ffmpeg is available.
    if (hasCommand("ffmpeg")) {
      const wav = join(mkdtempSync(join(tmpdir(), "voice-spike-")), `${basename(file, extname(file))}.wav`);
      execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-ar", "16000", "-ac", "1", wav]);
      for (const model of candidates) {
        const r = await transcribe(model, readFileSync(wav), "wav", true);
        report(r.ok, `e ${model} format=wav (control)`, r.detail);
      }
    } else {
      console.log("SKIP e wav control: ffmpeg not available in the runner");
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.log(`FAIL unexpected: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  process.exit(1);
});
