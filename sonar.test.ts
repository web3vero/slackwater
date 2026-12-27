import { expect, test } from "bun:test"
import { bestHour, GREENS, level, sonarSvg } from "./sonar.js"

test("echo height and color follow the score", () => {
  expect([0, 49, 50, 64, 65, 79, 80, 100].map(level)).toEqual([0, 0, 1, 1, 2, 2, 3, 3])
  const svg = sonarSvg([{ score: 84 }, { score: 42 }])
  // 84 lights 8 squares in the brightest green; 42 lights 4 in the darkest. The fish and sweep add 2 more.
  expect(svg.split(GREENS[3]).length - 1).toBe(8 + 2)
  expect(svg.split(GREENS[0]).length - 1).toBe(4)
})
test("draws at most 24 hours and nothing from odd input", () => {
  expect(sonarSvg([])).toBe("")
  expect(sonarSvg(Array(40).fill({ score: 50 })).split("<rect").length - 1).toBe(24 * 10 + 1)
  expect(sonarSvg([{ score: '"><script>' }, { score: 900 }])).not.toContain("script")
})
test("the fish never marks an hour the agent would refuse", () => {
  expect(bestHour([{ score: 60, avoid: [] }, { score: 95, avoid: ["storms in the forecast"] }, { score: 70, avoid: [] }])).toBe(2)
  expect(bestHour([{ score: 95, avoid: ["not fully in daylight"] }])).toBe(-1)
  expect(sonarSvg([{ score: 95, avoid: ["not fully in daylight"] }])).not.toContain("<text")
})
