import { mkdir, rename } from "node:fs/promises"
import { runLimited } from "./guard"
import type { toPick } from "./checker"

// Partner calls go through Fly's connector gateway, so this Sprite never holds a key.
// Every step is optional: a failure is reported and never stops the forecast run.
export type Pick = NonNullable<ReturnType<typeof toPick>>
type Step = { status: "done" | "not connected" | "failed" | "skipped"; detail?: string; [key: string]: unknown }

const INDEX = "slackwater-windows"
export const AUDIO_DIR = process.env.AUDIO_DIR ?? new URL("./audio", import.meta.url).pathname

// Daily clips are made for these voices only. The first is the default.
export const VOICES = [
  { id: "aura-2-athena-en", label: "Athena (calm, American)" },
  { id: "aura-2-orion-en", label: "Orion (easygoing, American)" },
  { id: "aura-2-draco-en", label: "Draco (warm, British)" },
] as const

const LOOKUP_TIMEOUT = Number(process.env.LOOKUP_TIMEOUT ?? 10_000)
const LOOKUP_TOTAL_TIMEOUT = Number(process.env.LOOKUP_TOTAL_TIMEOUT ?? 12_000)

export async function gateway(provider: string): Promise<string | null> {
  const deadline = Date.now() + LOOKUP_TOTAL_TIMEOUT
  for (let attempt = 1; attempt <= 3; attempt++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    try {
      const text = await runLimited(["sprite-env", "connectors", "find", provider], Math.min(LOOKUP_TIMEOUT, remaining))
      const data = JSON.parse(text) as { match?: string; connector?: { gateway_base_url?: string } }
      return data.match === "connected" ? data.connector?.gateway_base_url ?? null : null
    } catch {
      if (attempt === 3 || Date.now() >= deadline) break
      await Bun.sleep(Math.min(300 * attempt, Math.max(0, deadline - Date.now())))
    }
  }
  throw new Error("connector lookup failed")
}

async function call(url: string, init: RequestInit = {}, limitMs = 15_000) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(limitMs) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response
}
// The first call after a Sprite wakes can hang, so try up to three times with a short limit.
// Only for calls that are safe to repeat: never for Deepgram (paid; it has its own single retry) or Box writes (the upload has its own retry).
export async function repeatable(url: string, init: RequestInit, limitMs = 5_000) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(limitMs) })
      if (!response.ok && response.status < 500) {
        void response.body?.cancel().catch(() => {})
        throw new Error(`HTTP ${response.status}`, { cause: "final" })
      }
      // Read within this attempt. A timeout after headers is still a failed read and
      // retries the idempotent Pinecone request instead of returning a stuck body.
      const body = await response.arrayBuffer()
      if (response.ok) return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
      if (attempt === 3) throw new Error(`HTTP ${response.status}`, { cause: "final" })
    } catch (error) {
      if (attempt === 3 || (error as Error).cause === "final") throw error
    }
    await Bun.sleep(700 * attempt)
  }
}
const post = (body: unknown, headers = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) })

async function step(provider: string, base: () => Promise<string | null>, work: (base: string) => Promise<Step>): Promise<Step> {
  try {
    const url = await base()
    return url ? await work(url) : { status: "not connected" }
  } catch (error) {
    return { status: "failed", detail: `${provider}: ${error instanceof Error ? error.message : "error"}` }
  }
}

const when = (iso: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", hour: "numeric",
}).format(new Date(iso))

export const describe = (p: Pick) =>
  `${p.forecast ?? "Unknown sky"}, wind ${p.windMph} mph, rain chance ${p.precipitationChance ?? "unknown"} percent, ${p.tide ? `${p.tide.minutes} minutes from ${p.tide.type === "H" ? "high" : "low"} tide` : "tide unknown"}`

const localTideTime = (gmt: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
}).format(new Date(`${gmt.replace(" ", "T")}:00Z`))

export const script = (p: Pick) =>
  `Slackwater, by Web3Vero. The best-scoring window for Vero Beach is ${when(p.startTime)}. ${p.forecast ?? "Unknown sky"}, wind ${p.windMph} miles per hour, rain chance ${p.precipitationChance ?? "unknown"} percent. ${p.tide ? `${p.tide.type === "H" ? "High" : "Low"} tide is at ${localTideTime(p.tide.time)}.` : "Tide time is unavailable."} The score is ${p.score} out of 100. This is for sheltered lagoon water, not the ocean or inlets, and it is a planning aid, not a safety forecast.`

// Finds the closest earlier window by its conditions, then saves this one.
export const remember = (p: Pick, base = () => gateway("pinecone")) => step("Pinecone", base, async (url) => {
  const version = { "X-Pinecone-API-Version": "2025-10" }
  const embedded = await (await repeatable(`${url}/embed`, post({
    model: "llama-text-embed-v2", parameters: { input_type: "passage", dimension: 384 }, inputs: [{ text: describe(p) }],
  }, version))).json() as { data: { values: number[] }[] }
  const values = embedded.data[0]!.values
  const found = await (await repeatable(`${url}/indexes/${INDEX}/query`, post({ vector: values, topK: 4, includeMetadata: true }, version))).json() as
    { matches?: { id: string; score: number; metadata?: Record<string, unknown> }[] }
  // The ID is the window's start time, so checking the same window twice updates it.
  await repeatable(`${url}/indexes/${INDEX}/vectors/upsert`, post({ vectors: [{ id: p.startTime, values, metadata: { score: p.score, summary: describe(p) } }] }, version))
  const similar = (found.matches ?? []).filter((m) => m.id !== p.startTime).slice(0, 3)
    .map((m) => ({ startTime: m.id, match: Math.round(m.score * 100), score: m.metadata?.score, summary: m.metadata?.summary }))
  return { status: "done", similar }
})

// Clip names carry the run time, so a page can only ever play the clip made for the run it shows.
export const clipName = (voice: string, clip: number) => `${voice}-${clip}.mp3`
export function clipFromPath(path: string): string | null {
  const match = /^\/audio\/([a-z0-9-]+)-(\d{13})\.mp3$/.exec(path)
  return match && VOICES.some((v) => v.id === match[1]) ? clipName(match[1]!, Number(match[2])) : null
}

// Full readings measured about 450 bytes a letter or more; the one that was cut off had under 300.
export const cutShort = (bytes: number, text: string) => bytes < text.length * 350

// Makes one short clip per voice. Visitors only play saved files, so page views cost nothing.
export const speak = (p: Pick, clip: number, base = () => gateway("deepgram"), dir = AUDIO_DIR) => step("Deepgram", base, async (url) => {
  await mkdir(dir, { recursive: true })
  // Written as one word, the voices spell the brand out letter by letter.
  const text = script(p).replace("Web3Vero", "Web 3 Vero")
  // A full reading took 8 seconds when measured and sometimes far longer, so allow 45 and make the voices together.
  await Promise.all(VOICES.map(async (voice) => {
    const record = async () => (await call(`${url}/v1/speak?model=${voice.id}&encoding=mp3`, post({ text }), 45_000)).arrayBuffer()
    let audio = await record()
    // Deepgram once sent half a reading, without the safety line, and called it a success. One more try, then give up.
    if (cutShort(audio.byteLength, text)) audio = await record()
    if (cutShort(audio.byteLength, text)) throw new Error("audio was cut short")
    const file = `${dir}/${clipName(voice.id, clip)}`
    await Bun.write(`${file}.tmp`, audio)
    await rename(`${file}.tmp`, file)
  }))
  return { status: "done", voices: VOICES.length, characters: text.length * VOICES.length, clip }
})

// Refuses any Box account that holds something other than our own folder.
export const archive = (p: Pick, at: string, base = () => gateway("box"), retryMs = 1_500) => step("Box", base, async (url) => {
  const root = await (await repeatable(`${url}/2.0/folders/0/items?limit=100`, {})).json() as { total_count: number; entries: { id: string; type: string; name: string }[] }
  const ours = root.entries.find((e) => e.type === "folder" && e.name === "Slackwater")
  if (root.total_count > (ours ? 1 : 0)) return { status: "skipped", detail: "Box account is not empty" }
  const folder = ours?.id ?? (await (await call(`${url}/2.0/folders`, post({ name: "Slackwater", parent: { id: "0" } }))).json() as { id: string }).id
  const form = new FormData()
  form.append("attributes", JSON.stringify({ name: `forecast-${at.replace(/[:.]/g, "-")}.txt`, parent: { id: folder } }))
  form.append("file", new Blob([script(p)], { type: "text/plain" }), "forecast.txt")
  // Fly's gateway has its own address for Box uploads and refuses Box's usual ones.
  // One retry after a server error or a timeout. The file name is unique to this run and Box
  // refuses a second file with the same name (409), so a retry can't leave two copies. A 409 on
  // the retry means the first try was saved after all.
  for (let attempt = 1; ; attempt++) {
    const error = await call(`${url}/upload/files/content`, { method: "POST", body: form }).then(() => null, (e: Error) => e)
    if (!error || (attempt === 2 && error.message === "HTTP 409")) return { status: "done" }
    if (attempt === 2 || /^HTTP 4/.test(error.message)) throw error
    await Bun.sleep(retryMs)
  }
})
