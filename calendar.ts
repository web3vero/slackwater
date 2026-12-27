import { inDaylight } from "./daylight"
import { chainIsIntact, type Run } from "./chain"

type Pick = { startTime: string; score: number; windMph: number | null; precipitationChance: number | null; forecast: string; tide?: { time: string; type: string } | null }

export const WATER = "For sheltered lagoon water near Vero Beach. Doesn't cover the ocean, inlets, waves, gusts or marine warnings."

const newest = (runs: Run[]) => runs.findLast((r) => r.body.horizonHours !== 24)
export const latestPick = (runs: Run[]) => newest(runs)?.body.recommended as Pick | null | undefined

// The window worth putting on a calendar: the newest 48-hour pick, only if the checker agreed, it is in daylight and it isn't over.
export function calendarPick(runs: Run[], now = Date.now()) {
  const run = newest(runs), pick = latestPick(runs)
  const agreed = (run?.body.checker as { verdict?: string } | undefined)?.verdict === "agree"
  if (!run || !pick || !agreed || !(Date.parse(pick.startTime) + 3_600_000 > now) || !inDaylight(Date.parse(pick.startTime))) return null
  return { pick, checkedAt: String(run.body.at) }
}

// Calendar files need commas, semicolons, backslashes and new lines escaped (RFC 5545, 3.3.11).
const text = (value: unknown) => String(value).replace(/[\\;,]/g, "\\$&").replace(/\r?\n|\r/g, "\\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
const stamp = (iso: string | number) => new Date(iso).toISOString().replace(/[-:]|\.\d+/g, "")
const local = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso))

// Lines are capped at 75 bytes; longer ones continue on the next line after a space.
function fold(line: string) {
  const out: string[] = []
  let part = ""
  for (const char of line) {
    if (Buffer.byteLength(part + char) > 74) { out.push(part); part = "" }
    part += char
  }
  return [...out, part].join("\r\n ")
}

// What the web route serves: the file, or null. An altered or malformed history exports nothing instead of crashing.
// `start` is the window the visitor was looking at; a newer pick must not be swapped in silently.
export function calendarFile(runs: Run[], now = Date.now(), start: string | null = null) {
  try {
    const found = chainIsIntact(runs) ? calendarPick(runs, now) : null
    return found && (start === null || start === found.pick.startTime) ? toCalendar(found) : null
  } catch { return null }
}

export function toCalendar({ pick, checkedAt }: { pick: Pick; checkedAt: string }) {
  const start = Date.parse(pick.startTime)
  const details = [
    `Score ${pick.score} out of 100. ${pick.forecast}.`,
    pick.windMph == null ? "Wind not reported." : `Wind ${pick.windMph} mph.`,
    pick.precipitationChance == null ? "Rain chance not reported." : `${pick.precipitationChance}% chance of rain.`,
    pick.tide ? `${pick.tide.type === "H" ? "High" : "Low"} tide ${local(`${pick.tide.time.replace(" ", "T")}:00Z`)}.` : "",
  ].filter(Boolean).join(" ")
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Web3Vero//Slackwater//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    // The same window always gets the same id, so adding it twice doesn't make two events.
    `UID:${stamp(start)}@slackwater-camic.sprites.app`, `DTSTAMP:${stamp(checkedAt)}`,
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + 3_600_000)}`,
    `SUMMARY:${text(`On the water (Slackwater score ${pick.score})`)}`, `LOCATION:${text("Vero Beach, Florida")}`,
    `DESCRIPTION:${text(`${details}\nForecast checked ${local(checkedAt)} Eastern. Forecasts change, so look again before you go: https://slackwater-camic.sprites.app\nAfterwards, log your catch: https://slackwater-camic.sprites.app/#log-${start / 1000}-${pick.score}\n${WATER}\nA planning aid, not a navigation, surf or safety forecast.`)}`,
    "TRANSP:TRANSPARENT",
    // The follow-up: a reminder when the hour ends. Calendars that ignore reminders still show the link above.
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER;RELATED=END:PT0S", "DESCRIPTION:How did it go? Log your catch on Slackwater.", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n"
}
