import { expect, test } from "bun:test"
import { calendarFile, calendarPick, toCalendar } from "./calendar"
import { sha256, type Run } from "./chain"

const now = Date.parse("2026-12-27T12:00:00Z")
const pick = { startTime: "2026-12-28T09:00:00-05:00", score: 86, windMph: 5, precipitationChance: 1, forecast: "Clear", tide: { time: "2026-12-29 02:32", type: "L" } }
const run = (body: Record<string, unknown>) => ({ sequence: 1, previous: "", hash: "", body: { at: "2026-12-27T06:45:48.154Z", horizonHours: 48, recommended: pick, checker: { verdict: "agree" }, ...body } }) as Run

test("exports only a current pick that the checker agreed with", () => {
  expect(calendarPick([run({})], now)?.pick.score).toBe(86)
  // The newest 48-hour run decides, even when it recommends nothing. 24-hour runs are ignored.
  expect(calendarPick([run({}), run({ horizonHours: 24, recommended: null })], now)?.pick.score).toBe(86)
  expect(calendarPick([run({}), run({ recommended: null, checker: { verdict: "veto" } })], now)).toBeNull()
  expect(calendarPick([run({ checker: { verdict: "unavailable" } })], now)).toBeNull()
  expect(calendarPick([run({})], Date.parse("2026-12-28T15:00:00Z"))).toBeNull()
  expect(calendarPick([run({ recommended: { ...pick, startTime: "2026-12-28T21:00:00-05:00" } })], now)).toBeNull()
  expect(calendarPick([], now)).toBeNull()
})
test("writes the right hour, in a valid calendar file", () => {
  const file = toCalendar(calendarPick([run({})], now)!)
  expect(file).toContain("\r\nDTSTART:20261228T140000Z\r\nDTEND:20261228T150000Z\r\n")
  const open = file.replace(/\r\n /g, "")
  expect(open).toContain("Low tide Mon\\, Dec 28\\, 9:32 PM.")
  expect(open).toContain("not a navigation\\, surf or safety forecast")
  expect(open).toContain("/#log-1798466400-86")
  expect(open).toContain("TRIGGER;RELATED=END:PT0S")
  for (const line of file.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75)
})
test("forecast text can't add its own calendar lines", () => {
  const file = toCalendar({ checkedAt: "2026-12-27T06:45:48.154Z", pick: { ...pick, forecast: "Clear\r\nEND:VEVENT\nATTACH:x;y" } })
  expect(file.match(/^END:VEVENT/gm)?.length).toBe(1)
  expect(file).not.toMatch(/^ATTACH/m)
})
test("a malformed or altered history exports nothing and never throws", () => {
  // Built exactly like a real first record, so only the odd content is being tested.
  const chained = (body: Record<string, unknown>) => { const r = run(body), previous = "GENESIS"; return [{ ...r, previous, hash: sha256(`1\n${previous}\n${JSON.stringify(r.body)}`) }] as Run[] }
  expect(calendarFile(chained({}), now)).toContain("BEGIN:VEVENT")
  expect(calendarFile(chained({ at: undefined }), now)).toBeNull()
  expect(calendarFile(chained({ at: "x" }), now)).toBeNull()
  expect(calendarFile(chained({ recommended: { ...pick, tide: { type: "H" } } }), now)).toBeNull()
  expect(calendarFile([null] as unknown as Run[], now)).toBeNull()
  expect(calendarFile([{ ...chained({})[0], hash: "bad" }], now)).toBeNull()
})
test("won't hand over a different window from the one on the visitor's page", () => {
  const body = run({}).body, runs = [{ sequence: 1, previous: "GENESIS", body, hash: sha256(`1\nGENESIS\n${JSON.stringify(body)}`) }] as Run[]
  expect(calendarFile(runs, now, pick.startTime)).toContain("BEGIN:VEVENT")
  expect(calendarFile(runs, now, "2026-12-28T10:00:00-05:00")).toBeNull()
})
