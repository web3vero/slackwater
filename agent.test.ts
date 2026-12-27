import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { appendRun, chainIsIntact, readRuns } from "./chain"
import { check, pickBest, toPick, type Proposal } from "./checker"
import { scoreConditions } from "./index"

const now = Date.parse("2026-12-27T14:00:00Z")
function proposal(period = {}, rest: Partial<Proposal> = {}): Proposal {
  const periods = [{ startTime: "2026-12-27T15:00:00Z", endTime: "2026-12-27T16:00:00Z", name: "", temperature: 70, temperatureUnit: "F",
    windSpeed: "5 mph", windDirection: "E", probabilityOfPrecipitation: { value: 10 }, shortForecast: "Sunny", ...period }]
  const tides = rest.tides ?? [{ t: "2026-12-27 15:30", v: "1.2", type: "H" as const }]
  const best = pickBest(periods, tides, now)
  return { now, updatedAt: "2026-12-27T13:00:00Z", periods, tides, pick: best && toPick(best), ...rest }
}

test("agrees with a sound pick", () => expect(check(proposal())).toMatchObject({ verdict: "agree", reasons: [] }))
test("vetoes a tampered score", () => {
  const p = proposal(); p.pick!.score += 1
  expect(check(p).reasons).toEqual(["proposed pick does not match the recalculated one"])
})
test("vetoes storms, high wind, missing rain, missing tides and stale data", () => {
  // The agent never proposes these, so force the proposal and make sure the checker still refuses it.
  const forced = (period: object) => { const p = proposal(period); return check({ ...p, pick: toPick(scoreConditions(p.periods, p.tides, now)[0]!) }).reasons }
  const none = "no suitable daylight hour to recommend"
  expect(forced({ shortForecast: "Chance Thunderstorms" })).toEqual(["storms in the forecast", none])
  expect(forced({ windSpeed: "15 to 25 mph" })).toEqual(["wind above 20 mph", none])
  expect(forced({ startTime: "2026-12-27T23:00:00Z", endTime: "2026-12-28T00:00:00Z" })).toEqual(["not fully in daylight", none])
  expect(check(proposal({ probabilityOfPrecipitation: { value: null } })).reasons).toEqual(["no rain data"])
  expect(check(proposal({}, { tides: [] })).reasons).toEqual(["no tide data"])
  expect(check(proposal({}, { updatedAt: "2026-12-26T10:00:00Z" })).verdict).toBe("veto")
  expect(check(proposal({}, { updatedAt: "nonsense" })).verdict).toBe("veto")
})
test("vetoes when nothing is left to score", () => expect(check({ ...proposal(), periods: [] }).verdict).toBe("veto"))
test("chain detects an edited run and refuses to extend it", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "slack-")), "runs.jsonl")
  await appendRun({ a: 1 }, file); await appendRun({ a: 2 }, file)
  expect(chainIsIntact(await readRuns(file))).toBe(true)
  await Bun.write(file, (await Bun.file(file).text()).replace('"a":1', '"a":9'))
  expect(chainIsIntact(await readRuns(file))).toBe(false)
  await expect(appendRun({ a: 3 }, file)).rejects.toThrow("hash check")
})

test("never treats missing wind as calm", () => {
  expect(check(proposal({ windSpeed: "" })).verdict).toBe("veto")
  expect(check(proposal({ windSpeed: null })).verdict).toBe("veto")
})
test("vetoes a false wind claim and missing forecast text", () => {
  const p = proposal({ windSpeed: "18 mph" }); p.pick!.windMph = 2
  expect(check(p).verdict).toBe("veto")
  expect(check(proposal({ shortForecast: undefined })).reasons).toEqual(["no forecast text"])
})
test("prefers complete data and skips windows already under way", () => {
  const base = proposal().periods[0]!
  const noRain = { ...base, startTime: "2026-12-27T16:00:00Z", endTime: "2026-12-27T17:00:00Z", probabilityOfPrecipitation: { value: null }, windSpeed: "0 mph" }
  expect(pickBest([base, noRain], proposal().tides, now)?.startTime).toBe(base.startTime)
  expect(pickBest([{ ...base, startTime: "2026-12-27T13:01:00Z", endTime: "2026-12-27T14:01:00Z" }], proposal().tides, now)).toBeNull()
})
test("simultaneous appends keep the chain intact", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "slack-")), "runs.jsonl")
  await Promise.all(Array.from({ length: 8 }, (_, i) => appendRun({ i }, file)))
  const runs = await readRuns(file)
  expect(runs).toHaveLength(8); expect(chainIsIntact(runs)).toBe(true)
})
test("skips a better-scoring hour that is dark, stormy or windy", () => {
  const base = proposal({ windSpeed: "10 mph" }).periods[0]!
  const calm = { ...base, windSpeed: "0 mph" }
  const dark = { ...calm, startTime: "2026-12-28T02:00:00Z", endTime: "2026-12-28T03:00:00Z" }
  const storm = { ...calm, startTime: "2026-12-27T16:00:00Z", endTime: "2026-12-27T17:00:00Z", shortForecast: "Showers And Thunderstorms Likely" }
  expect(pickBest([base, dark, storm], proposal().tides, now)?.startTime).toBe(base.startTime)
})
