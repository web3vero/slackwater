import { calendarFile, latestPick } from "./calendar"
import { chainIsIntact, readRuns } from "./chain"
import { AUDIO_DIR, clipFromPath, VOICES } from "./partners"
import { inDaylight, LAT, LON } from "./daylight"
import { cached, limiter, SECURITY_HEADERS, runLimited } from "./guard"

export type ForecastPeriod = {
  startTime: string
  endTime: string
  name: string
  temperature: number
  temperatureUnit: string
  windSpeed: string | null
  windDirection: string
  probabilityOfPrecipitation?: { value: number | null }
  shortForecast: string
}

export type TidePrediction = { t: string; v: string; type: "H" | "L" }

export type ScoredPeriod = {
  startTime: string
  endTime: string
  label: string
  temperature: number
  windMph: number
  windDirection: string
  precipitationChance: number | null
  forecast: string
  windScore: number
  rainScore: number | null
  tideScore: number | null
  nearestTide: { time: string; type: "H" | "L"; minutes: number } | null
  score: number
  avoid: string[]
}

const TIDE_STATION = "8722125"
const USER_AGENT = "Slackwater Hack-mas demo (NOAA public data)"

// Reasons an hour is never recommended, however well it scores. The page, the agent and the checker all use this list.
function reasonsToAvoid(period: ForecastPeriod, windMph: number): string[] {
  const reasons: string[] = []
  if (!inDaylight(Date.parse(period.startTime), Date.parse(period.endTime))) reasons.push("not fully in daylight")
  if (windMph > 20) reasons.push("wind above 20 mph")
  if (/thunder|storm|hurricane|tornado|squall|tropical|waterspout/i.test(period.shortForecast ?? "")) reasons.push("storms in the forecast")
  return reasons
}

const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value))

function tideInstant(value: string): number {
  // The NOAA tide response is requested in GMT and has no trailing zone marker.
  return Date.parse(`${value.replace(" ", "T")}:00Z`)
}

function windMaximum(value: string | null): number | null {
  const values = value?.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? []
  return values.length ? Math.max(...values) : null
}

export function scoreConditions(periods: ForecastPeriod[], tides: TidePrediction[], now = Date.now()): ScoredPeriod[] {
  const sortedTides = tides
    .map((tide) => ({ ...tide, instant: tideInstant(tide.t) }))
    .filter((tide) => Number.isFinite(tide.instant))

  return periods
    .filter((period) => Date.parse(period.endTime) > now)
    // A period with no wind reading can't be scored; counting it as calm would be unsafe.
    .flatMap((period) => {
      const windMph = windMaximum(period.windSpeed)
      if (windMph === null) return []
      const precipitationChance = period.probabilityOfPrecipitation?.value ?? null
      const windScore = Math.round(clamp(100 - windMph * 5))
      const rainScore = precipitationChance === null ? null : Math.round(clamp(100 - precipitationChance))
      const midpoint = (Date.parse(period.startTime) + Date.parse(period.endTime)) / 2
      const nearest = sortedTides
        .map((tide) => ({ tide, minutes: Math.abs(tide.instant - midpoint) / 60_000 }))
        .sort((a, b) => a.minutes - b.minutes)[0]
      const nearestTide = nearest
        ? { time: nearest.tide.t, type: nearest.tide.type, minutes: Math.round(nearest.minutes) }
        : null
      const tideScore = nearestTide ? Math.round(clamp(100 - nearestTide.minutes * (100 / 60))) : null

      // Missing rainfall data is not silently treated as zero. When tides are absent,
      // renormalize the wind/rain weights and expose that gap in the returned fields.
      const score = tideScore !== null && rainScore !== null
        ? Math.round(windScore * 0.5 + rainScore * 0.2 + tideScore * 0.3)
        : rainScore !== null
          ? Math.round(windScore * 0.7 + rainScore * 0.3)
          : windScore

      return {
        startTime: period.startTime,
        endTime: period.endTime,
        label: period.name,
        temperature: period.temperature,
        windMph,
        windDirection: period.windDirection,
        precipitationChance,
        forecast: period.shortForecast,
        windScore,
        rainScore,
        tideScore,
        nearestTide,
        score,
        avoid: reasonsToAvoid(period, windMph),
      }
    })
}

function localDateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}${value.month}${value.day}`
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/geo+json, application/json",
      "User-Agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) throw new Error(`NOAA returned HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export async function fetchRaw() {
  const point = await fetchJson<{ properties: { forecastHourly: string; timeZone: string } }>(
    `https://api.weather.gov/points/${LAT},${LON}`,
  )
  const [forecast, tideResponse] = await Promise.all([
    fetchJson<{ properties: { updateTime: string; periods: ForecastPeriod[] } }>(point.properties.forecastHourly),
    fetchJson<{ predictions: TidePrediction[] }>(
      `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&begin_date=${localDateKey(new Date(), point.properties.timeZone)}&end_date=${localDateKey(new Date(Date.now() + 7 * 86_400_000), point.properties.timeZone)}&datum=MLLW&station=${TIDE_STATION}&time_zone=gmt&units=english&interval=hilo&format=json`,
    ),
  ])
  return {
    timeZone: point.properties.timeZone,
    updatedAt: forecast.properties.updateTime,
    periods: forecast.properties.periods,
    tides: tideResponse.predictions,
  }
}

async function fetchConditions() {
  const raw = await fetchRaw()
  return {
    location: "Vero Beach, Florida",
    timeZone: raw.timeZone,
    updatedAt: raw.updatedAt,
    station: TIDE_STATION,
    periods: scoreConditions(raw.periods, raw.tides),
  }
}

type ConnectorMatch = "connected" | "restricted" | "available" | "none" | "unknown"
const CONNECTOR_NAMES = ["pinecone", "deepgram", "box"] as const

async function discoverConnector(name: (typeof CONNECTOR_NAMES)[number]) {
  try {
    const output = await runLimited(["sprite-env", "connectors", "find", name], 10_000)
    const data = JSON.parse(output) as { match?: string; connector?: { match?: string } }
    const raw = data.match ?? data.connector?.match
    const match = ["connected", "restricted", "available", "none"].includes(raw ?? "")
      ? raw as ConnectorMatch
      : "unknown"
    return { name, match, reason: null }
  } catch {
    return { name, match: "unknown" as ConnectorMatch, reason: "Available only inside an authenticated Sprite" }
  }
}

const page = await Bun.file(new URL("./index.html", import.meta.url)).text()
// The page's scripts, by exact name, so no path from the visitor reaches the disk.
const scripts = new Map(await Promise.all(["catch-log.js", "waves.js", "sonar.js"].map(async (name) => [`/${name}`, await Bun.file(new URL(`./${name}`, import.meta.url)).text()] as const)))

// Shared limit and short caches, so visitors can't flood NOAA or start a process per request.
const allowApi = limiter(120, 60_000)
const conditions = cached(300_000, fetchConditions)
const connectors = cached(300_000, () => Promise.all(CONNECTOR_NAMES.map(discoverConnector)))

export function createServer(port = Number(process.env.PORT ?? 4180)) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const response = await route(request)
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value)
      return response
    },
  })
}

// The web app is read-only: it has no write route, and every other method is refused.
async function route(request: Request): Promise<Response> {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Read only", { status: 405, headers: { Allow: "GET, HEAD" } })
      }
      const url = new URL(request.url)
      if ((url.pathname.startsWith("/api/") || url.pathname === "/calendar.ics") && !allowApi()) {
        return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60" } })
      }
      if (url.pathname === "/") return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8" } })
      const script = scripts.get(url.pathname)
      if (script) return new Response(script, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } })
      if (url.pathname === "/api/conditions") {
        try {
          return Response.json(await conditions(), { headers: { "Cache-Control": "public, max-age=300" } })
        } catch (error) {
          console.error(error)
          return Response.json({ error: "NOAA data unavailable" }, { status: 502 })
        }
      }
      if (url.pathname === "/api/connectors") {
        return Response.json(await connectors())
      }
      if (url.pathname === "/api/runs") {
        try {
          const runs = await readRuns()
          // Older runs could pick a dark hour. The page is told, so it never shows one as a recommendation.
          const saved = latestPick(runs)
          return Response.json({ dark: !!saved && !inDaylight(Date.parse(saved.startTime)), intact: chainIsIntact(runs), runs: runs.slice(-10).reverse(), voices: VOICES })
        } catch {
          return Response.json({ intact: false, runs: [], error: "Run history is unreadable" }, { status: 500 })
        }
      }
      if (url.pathname === "/calendar.ics") {
        const runs = await readRuns().catch(() => [])
        const file = calendarFile(runs, Date.now(), url.searchParams.get("start"))
        if (!file) return new Response("That pick has passed or been replaced. Go back and reload the page for the current one.", { status: 404 })
        return new Response(file, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="slackwater.ics"', "Cache-Control": "no-cache" } })
      }
      // Only the listed voices can be requested, so no path from the visitor reaches the disk.
      const clipFile = clipFromPath(url.pathname)
      if (clipFile) {
        const clip = Bun.file(`${AUDIO_DIR}/${clipFile}`)
        if (await clip.exists()) return new Response(clip, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-cache" } })
      }
      if (url.pathname === "/healthz") return Response.json({ ok: true })
      return new Response("Not found", { status: 404 })
}

if (import.meta.main) {
  const server = createServer()
  console.log(`Slackwater listening at ${server.url}`)
}
