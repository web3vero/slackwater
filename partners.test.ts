import { afterAll, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { archive, clipFromPath, clipName, remember, repeatable, script, speak, VOICES, type Pick } from "./partners"

const pick: Pick = { startTime: "2026-12-28T21:00:00-05:00", score: 86, windMph: 5, precipitationChance: 1, forecast: "Clear", tide: { time: "2026-12-29 02:32", type: "L", minutes: 2 } }
const seen: string[] = []
const FULL = "x".repeat(200_000)  // about the size of a complete reading
let boxEntries: object[] = []
const mock = Bun.serve({ port: 0, async fetch(request) {
  const path = new URL(request.url).pathname
  seen.push(`${request.method} ${path}`)
  if (path === "/embed") return Response.json({ data: [{ values: [0.1, 0.2] }] })
  if (path.endsWith("/query")) return Response.json({ matches: [{ id: pick.startTime, score: 1 }, { id: "2026-12-20T09:00:00-05:00", score: 0.914, metadata: { score: 80, summary: "Clear" } }] })
  if (path.endsWith("/items")) return Response.json({ total_count: boxEntries.length, entries: boxEntries })
  if (path === "/2.0/folders") return Response.json({ id: "7" })
  if (path === "/v1/speak") return new Response(FULL)
  return Response.json({})
} })
const base = async () => mock.url.href.slice(0, -1)
afterAll(() => mock.stop(true))

test("memory leaves out the window being checked", async () =>
  expect(await remember(pick, base)).toMatchObject({ status: "done", similar: [{ startTime: "2026-12-20T09:00:00-05:00", match: 91, score: 80 }] }))
test("voice makes one clip per listed voice", async () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-"))
  expect(await speak(pick, 1798370000000, base, dir)).toMatchObject({ status: "done", voices: VOICES.length })
  expect(readdirSync(dir).sort()).toEqual(VOICES.map((v) => clipName(v.id, 1798370000000)).sort())
})
test("script names the owner, local tide time and limits", () => {
  expect(script(pick)).toContain("by Web3Vero"); expect(script(pick)).toContain("Monday, December 28"); expect(script(pick)).toContain("Low tide is at 9:32 PM."); expect(script(pick)).toContain("not a safety forecast")
})
test("Box refuses an account that holds anything else, and writes nothing", async () => {
  boxEntries = [{ id: "1", type: "file", name: "taxes.pdf" }]; seen.length = 0
  expect(await archive(pick, "2026-12-27T11:30:00Z", base)).toMatchObject({ status: "skipped" })
  expect(seen.filter((s) => s.startsWith("POST"))).toEqual([])
  boxEntries = []
  expect(await archive(pick, "2026-12-27T11:30:00Z", base)).toMatchObject({ status: "done" })
  // Fly refuses any other upload address, and a paid or duplicating call must happen only once.
  expect(seen.filter((s) => s.endsWith("/files/content"))).toEqual(["POST /upload/files/content"])
})
test("a missing or failing partner is reported, never thrown", async () => {
  expect(await speak(pick, 1, async () => null)).toEqual({ status: "not connected" })
  expect((await remember(pick, async () => { throw new Error("down") })).status).toBe("failed")
})
test("only listed voices with a run time map to a file", () => {
  expect(clipFromPath(`/audio/${VOICES[0].id}-1798370000000.mp3`)).toBe(`${VOICES[0].id}-1798370000000.mp3`)
  for (const bad of ["/audio/other-1798370000000.mp3", `/audio/${VOICES[0].id}.mp3`, "/audio/../runs.jsonl", `/audio/%2e%2e-1798370000000.mp3`]) expect(clipFromPath(bad)).toBeNull()
})
// The second case leaves a child process holding the output open after the lookup is killed.
test.each(["exec ", ""])("a stuck connector lookup is cut off (%p)", async (start) => {
  const dir = mkdtempSync(join(tmpdir(), "stuck-"))
  await Bun.write(join(dir, "sprite-env"), `#!/bin/sh\n${start}sleep 6\n`)
  chmodSync(join(dir, "sprite-env"), 0o755)
  const child = Bun.spawn([process.execPath, "-e", `import { gateway } from "${import.meta.dir}/partners"; await gateway("box").catch((e) => console.log(e.message))`],
    { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOOKUP_TIMEOUT: "300", LOOKUP_TOTAL_TIMEOUT: "1000" }, stdout: "pipe" })
  expect(await new Response(child.stdout).text()).toContain("connector lookup failed")
}, 4000)
test("a hung connector lookup retries inside its total budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "retry-lookup-"))
  const counter = join(dir, "count")
  await Bun.write(join(dir, "sprite-env"), `#!/bin/sh
if [ -f "$LOOKUP_COUNTER" ]; then n="$(cat "$LOOKUP_COUNTER")"; else n=0; fi
n=$((n + 1))
printf '%s' "$n" > "$LOOKUP_COUNTER"
if [ "$n" = "1" ]; then exec sleep 30; fi
printf '%s\\n' '{"match":"connected","connector":{"gateway_base_url":"https://pinecone.gateway.invalid"}}'
`)
  chmodSync(join(dir, "sprite-env"), 0o755)
  const child = Bun.spawn([process.execPath, "-e", `import { gateway } from "${import.meta.dir}/partners"; console.log(await gateway("pinecone"))`], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, LOOKUP_TIMEOUT: "250", LOOKUP_TOTAL_TIMEOUT: "2000", LOOKUP_COUNTER: counter },
    stdout: "pipe",
  })
  expect(await new Response(child.stdout).text()).toContain("https://pinecone.gateway.invalid")
}, 4000)
test("repeatable calls survive a hang, but don't retry a refusal", async () => {
  let hits = 0
  const flaky = Bun.serve({ port: 0, async fetch(request) {
    hits++
    if (request.url.endsWith("/no")) return new Response("", { status: 403 })
    if (hits === 1) await Bun.sleep(400)
    return new Response("ok")
  } })
  try {
    expect(await (await repeatable(`${flaky.url}slow`, {}, 100)).text()).toBe("ok")
    expect(hits).toBe(2)
    hits = 0
    await expect(repeatable(`${flaky.url}no`, {}, 100)).rejects.toThrow("HTTP 403")
    expect(hits).toBe(1)
  } finally { flaky.stop(true) }
})
test("repeatable retries when a successful response body stalls after headers", async () => {
  let hits = 0
  const bodyStall = Bun.serve({ port: 0, fetch() {
    hits++
    if (hits === 1) return new Response(new ReadableStream({ pull: () => new Promise(() => {}) }))
    return Response.json({ ok: true })
  } })
  try {
    expect(await (await repeatable(bodyStall.url.href, {}, 100)).json()).toEqual({ ok: true })
    expect(hits).toBe(2)
  } finally { bodyStall.stop(true) }
})
test("makes the voices together, and pays for each only once", async () => {
  let open = 0, most = 0; const asked: string[] = []
  const slow = Bun.serve({ port: 0, async fetch(request) {
    asked.push(new URL(request.url).searchParams.get("model")!); most = Math.max(most, ++open); await Bun.sleep(100); open--
    return new Response(FULL)
  } })
  expect(await speak(pick, 1798370000001, async () => slow.url.origin, mkdtempSync(join(tmpdir(), "voice-")))).toMatchObject({ status: "done" })
  expect(most).toBe(VOICES.length); expect(asked.sort()).toEqual(VOICES.map((v) => v.id).sort())
  slow.stop(true)
})
test("a reading that arrives cut short is tried once more, then reported", async () => {
  let calls = 0, good = true
  const flaky = Bun.serve({ port: 0, fetch: () => new Response(++calls > VOICES.length && good ? FULL : "x".repeat(90_000)) })
  const run = () => speak(pick, 1798370000002, async () => flaky.url.origin, mkdtempSync(join(tmpdir(), "voice-")))
  expect(await run()).toMatchObject({ status: "done" }); expect(calls).toBe(VOICES.length * 2)
  calls = 0; good = false
  expect(await run()).toMatchObject({ status: "failed", detail: "Deepgram: audio was cut short" }); expect(calls).toBeLessThanOrEqual(VOICES.length * 2)
  flaky.stop(true)
})

test("Box upload retries one server error, treats a repeat as saved, and never retries a refusal", async () => {
  // Each case lists the upload answers in order, then the expected result and number of uploads.
  for (const [answers, status, uploads] of [[[500, 201], "done", 2], [[500, 409], "done", 2], [[500, 500], "failed", 2], [[403], "failed", 1], [[409], "failed", 1]] as const) {
    let sent = 0
    const box = Bun.serve({ port: 0, fetch: async (request) => {
      const path = new URL(request.url).pathname
      if (path.endsWith("/items")) return Response.json({ total_count: 1, entries: [{ id: "7", type: "folder", name: "Slackwater" }] })
      const file = (await request.formData()).get("file") as File
      expect(await file.text()).toContain("Vero Beach") // the retry must carry the whole file again
      return Response.json({}, { status: answers[sent++] })
    } })
    expect(await archive(pick, "2026-12-27T11:30:00Z", async () => `http://127.0.0.1:${box.port}`, 1)).toMatchObject({ status })
    expect(sent).toBe(uploads)
    box.stop(true)
  }
})
