import { expect, test } from "bun:test"
import { inDaylight, sun } from "./daylight"

const LAT = 27.6386, LON = -80.3973
// Reference times from the astral astronomy library.
test.each([
  ["2026-12-28T12:11:11Z", "2026-12-28T22:35:19Z"],
  ["2026-06-21T10:26:55Z", "2026-06-22T00:19:47Z"],
  ["2027-03-20T11:25:50Z", "2027-03-20T23:32:37Z"],
  ["2027-09-23T11:10:41Z", "2027-09-23T23:16:52Z"],
])("sunrise %s and sunset %s are within two minutes", (rise, set) => {
  const day = sun((Date.parse(rise) + Date.parse(set)) / 2, LAT, LON)
  expect(Math.abs(day.rise - Date.parse(rise))).toBeLessThan(120_000)
  expect(Math.abs(day.set - Date.parse(set))).toBeLessThan(120_000)
})
test("an hour counts only if all of it is light", () => {
  const hour = (iso: string) => inDaylight(Date.parse(iso), Date.parse(iso) + 3_600_000, LAT, LON)
  // December 28: sunrise 7:11 AM, sunset 5:35 PM
  expect(["07:00", "08:00", "16:00", "17:00", "21:00", "00:00"].map((t) => hour(`2026-12-28T${t}:00-05:00`))).toEqual([false, true, true, false, false, false])
})
