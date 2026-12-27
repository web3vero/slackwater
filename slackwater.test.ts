import { describe, expect, test } from "bun:test"
import { scoreConditions, type ForecastPeriod, type TidePrediction } from "./index"

const now = Date.parse("2026-12-27T11:00:00Z")

function period(overrides: Partial<ForecastPeriod> = {}): ForecastPeriod {
  return {
    startTime: "2026-12-27T12:00:00Z",
    endTime: "2026-12-27T13:00:00Z",
    name: "Today",
    temperature: 72,
    temperatureUnit: "F",
    windSpeed: "5 to 10 mph",
    windDirection: "E",
    probabilityOfPrecipitation: { value: 20 },
    shortForecast: "Partly Sunny",
    ...overrides,
  }
}

const tide: TidePrediction = { t: "2026-12-27 12:00", v: "1.2", type: "H" }

describe("Slackwater NOAA planning score", () => {
  test("shows the weighted wind, rain and nearest-tide calculation", () => {
    const [result] = scoreConditions([period()], [tide], now)
    expect(result).toMatchObject({
      windMph: 10,
      windScore: 50,
      precipitationChance: 20,
      rainScore: 80,
      tideScore: 50,
      nearestTide: { time: tide.t, type: "H", minutes: 30 },
      score: 56,
    })
  })

  test("renormalizes wind and rain when tide predictions are absent", () => {
    const [result] = scoreConditions([period()], [], now)
    expect(result.tideScore).toBeNull()
    expect(result.score).toBe(59)
  })

  test("does not turn missing precipitation into a zero-percent chance", () => {
    const [result] = scoreConditions([period({ probabilityOfPrecipitation: undefined })], [tide], now)
    expect(result.precipitationChance).toBeNull()
    expect(result.rainScore).toBeNull()
    expect(result.score).toBe(50)
  })

  test("drops forecast periods that have already ended", () => {
    const ended = period({
      startTime: "2026-12-27T09:00:00Z",
      endTime: "2026-12-27T10:00:00Z",
    })
    expect(scoreConditions([ended, period()], [tide], now)).toHaveLength(1)
  })
})
