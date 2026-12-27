import { expect, test } from "bun:test"
import { addEntry, answers, cleanEntry, planFromLink, isDue, readLog, readPlan, toCsv, writeLog } from "./catch-log.js"

const memory = (seed: Record<string, string> = {}) => ({ getItem: (k: string) => seed[k] ?? null, setItem: (k: string, v: string) => { seed[k] = v } })

test("keeps entries, newest first, and limits what is stored", () => {
  const store = memory(), old = cleanEntry({ at: "2026-12-26T12:00:00Z", caught: "Snook", count: "2" })!, late = cleanEntry({ at: "2026-12-29T02:00:00Z", count: "-4", notes: "x".repeat(900), score: 86 })!
  writeLog(store, addEntry(addEntry([], late), old))
  expect(readLog(store).map((e: any) => [e.caught, e.count, e.score])).toEqual([["", 0, 86], ["Snook", 2, null]])
  expect(late.notes.length).toBe(300)
  expect(cleanEntry({ at: "not a date" })).toBeNull()
})
test("damaged or blocked storage gives an empty log, not a broken page", () => {
  expect(readLog(memory({ "slackwater.catches": "{oops" }))).toEqual([])
  expect(readLog(memory({ "slackwater.catches": '[null,{"at":"bad"},{"at":"2026-12-26T12:00:00Z"}]' })).length).toBe(1)
  expect(readLog({ getItem() { throw new Error("blocked") } })).toEqual([])
  expect(readPlan(memory({ "slackwater.plan": '{"start":"nope"}' }))).toBeNull()
})
test("asks only after the planned hour is over", () => {
  const plan = readPlan(memory({ "slackwater.plan": '{"start":"2026-12-28T21:00:00-05:00","score":86}' }))
  expect(isDue(plan, Date.parse("2026-12-29T02:59:00Z"))).toBe(false)
  expect(isDue(plan, Date.parse("2026-12-29T03:00:00Z"))).toBe(true)
  expect(isDue(null)).toBe(false)
})
test("the spreadsheet file can't run a formula or break its columns", () => {
  const csv = toCsv([cleanEntry({ at: "2026-12-26T12:00:00Z", caught: '=HYPERLINK("x")', count: 1, notes: "a,b" })])
  expect(csv).toContain(`"'=HYPERLINK(""x"")","1","a,b"`)
})
test("the calendar link carries its window, and only a well-formed one counts", () => {
  expect(planFromLink("#log-1798509600-86")).toEqual({ start: "2026-12-29T02:00:00.000Z", score: 86 })
  for (const bad of ["", "#catch-log", "#log-1-2", "#log-1798509600-86<x>"]) expect(planFromLink(bad)).toBeNull()
})
test("a catch logged around the planned hour answers the question", () => {
  const plan = { start: "2026-12-28T15:00:00Z" }
  expect(["13:59", "14:00", "15:20", "19:00", "19:01"].map((t) => answers(plan, `2026-12-28T${t}:00Z`))).toEqual([false, true, true, true, false])
})
test("keeps every entry, with no silent limit", () => {
  const store = memory()
  writeLog(store, Array.from({ length: 501 }, () => cleanEntry({ at: "2026-12-26T12:00:00Z" })))
  expect(readLog(store)).toHaveLength(501)
})
