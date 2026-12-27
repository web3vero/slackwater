import { sha256 } from "./chain"
import { limiter } from "./guard"
import { scoreConditions, type ForecastPeriod, type ScoredPeriod, type TidePrediction } from "./index"

// Runs on a separate Sprite with no internet access. It rescores the raw inputs
// itself, compares them with the proposal, then applies veto rules.
export type Proposal = {
  now: number
  updatedAt: string
  periods: ForecastPeriod[]
  tides: TidePrediction[]
  pick: ReturnType<typeof toPick> | null
}

export function pickBest(periods: ForecastPeriod[], tides: TidePrediction[], now: number): ScoredPeriod | null {
  // Only daylight, storm-free, moderate-wind windows that haven't started. Prefer complete data, because a missing
  // input changes the weights and can inflate a score.
  const upcoming = scoreConditions(periods, tides, now).filter((p) => Date.parse(p.startTime) >= now && !p.avoid.length)
  const complete = upcoming.filter((p) => p.rainScore !== null && p.tideScore !== null)
  return (complete.length ? complete : upcoming)
    .reduce<ScoredPeriod | null>((best, p) => (!best || p.score > best.score ? p : best), null)
}

export const toPick = (p: ScoredPeriod) => ({
  startTime: p.startTime, score: p.score, windMph: p.windMph,
  precipitationChance: p.precipitationChance, forecast: p.forecast ?? null, tide: p.nearestTide,
})

export function check(p: Proposal) {
  const reasons: string[] = []
  const best = pickBest(p.periods, p.tides, p.now)
  // Judge the proposed hour itself too, so a bad proposal is named for what it is.
  const proposed = p.pick && scoreConditions(p.periods, p.tides, p.now).find((hour) => hour.startTime === p.pick!.startTime)
  if (proposed) reasons.push(...proposed.avoid)
  if (!best) reasons.push("no suitable daylight hour to recommend")
  else {
    if (JSON.stringify(toPick(best)) !== JSON.stringify(p.pick)) reasons.push("proposed pick does not match the recalculated one")
    if (best.tideScore === null) reasons.push("no tide data")
    if (best.precipitationChance === null) reasons.push("no rain data")
    if (!best.forecast) reasons.push("no forecast text")
  }
  const ageHours = (p.now - Date.parse(p.updatedAt)) / 3_600_000
  if (!(ageHours >= 0 && ageHours <= 12)) reasons.push("forecast is older than 12 hours or has a bad timestamp")
  return { verdict: reasons.length ? "veto" as const : "agree" as const, reasons, inputHash: sha256(JSON.stringify([p.periods, p.tides])) }
}

if (import.meta.main) {
  // Fly only lets the slackwater Sprite call this service (service grant); this caps how often.
  const allow = limiter(30, 60_000)
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.PORT ?? 8080),
    maxRequestBodySize: 512 * 1024,
    async fetch(request) {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/check") return new Response("Not found", { status: 404 })
      if (!allow()) return Response.json({ error: "Too many requests" }, { status: 429 })
      try {
        return Response.json(check(await request.json() as Proposal))
      } catch {
        return Response.json({ error: "bad proposal" }, { status: 400 })
      }
    },
  })
  console.log(`Checker listening at ${server.url}`)
}
