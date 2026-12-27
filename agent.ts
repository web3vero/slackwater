import { appendRun, sha256 } from "./chain"
import { check, pickBest, toPick } from "./checker"
import { fetchRaw } from "./index"
import { archive, remember, speak } from "./partners"

// One scheduled run: read NOAA, pick a window, ask the checker Sprite, record the result.
const CHECKER_URL = process.env.CHECKER_URL ?? "http://check--tide-checker.sprite.internal/check"
const CHECK_TIMEOUT = 20_000
// `bun agent.ts` picks from the next 48 hours, the pick the page shows. `bun agent.ts 24` picks from
// the next 24. The schedule runs both, so memory gains real, checked windows to compare against.
const HOURS = process.argv[2] === "24" ? 24 : 48

async function decide(now: number) {
  const started = performance.now()
  const raw = await fetchRaw()
  const noaaMs = Math.round(performance.now() - started)
  const periods = raw.periods.slice(0, HOURS)
  const best = pickBest(periods, raw.tides, now)
  const pick = best && toPick(best)

  const checkStarted = performance.now()
  let checker: ReturnType<typeof check> | { verdict: "unavailable"; reasons: string[] }
  try {
    const response = await fetch(CHECKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ now, updatedAt: raw.updatedAt, periods, tides: raw.tides, pick }),
      signal: AbortSignal.timeout(CHECK_TIMEOUT),
    })
    if (!response.ok) throw new Error(`checker HTTP ${response.status}`)
    const reply = await response.json() as ReturnType<typeof check>
    // The checker must have judged exactly the inputs sent.
    if (reply.inputHash !== sha256(JSON.stringify([periods, raw.tides]))) throw new Error("checker judged different inputs")
    if (reply.verdict !== "agree" && reply.verdict !== "veto") throw new Error("checker sent no verdict")
    checker = reply
  } catch (error) {
    checker = { verdict: "unavailable", reasons: [error instanceof Error ? error.message : "checker failed"] }
  }
  const recommended = checker.verdict === "agree" ? pick : null
  const checkerMs = Math.round(performance.now() - checkStarted)
  // Partners only ever see a window the checker agreed with.
  const partners = recommended && await Promise.all([
    remember(recommended), 
    // Voice and Box only get the main pick, so each happens once a day.
    ...(HOURS === 48 ? [speak(recommended, now), archive(recommended, new Date(now).toISOString())] : []),
  ]).then(([memory, voice, box]) => ({ memory, voice, box }))
  return {
    forecastUpdatedAt: raw.updatedAt,
    // Only a window the checker agreed with is recommended.
    recommended,
    proposed: pick,
    checker,
    partners,
    ms: { noaa: noaaMs, checker: checkerMs },
  }
}

const now = Date.now()
let result: Record<string, unknown>
try {
  result = await decide(now)
} catch (error) {
  // A failed run is recorded too, so a gap in the history always means something.
  result = { recommended: null, failed: error instanceof Error ? error.message : "run failed" }
  process.exitCode = 1
}
console.log(JSON.stringify(await appendRun({ at: new Date(now).toISOString(), horizonHours: HOURS, ...result })))
