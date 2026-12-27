// The next 24 hours drawn like a fishfinder screen, in the greens of GitHub's dark contribution graph.
// Each column is one hour and its echo is the planning score. It draws forecasts; it does not detect fish.
export const GREENS = ["#0e4429", "#006d32", "#26a641", "#39d353"]
const EMPTY = "#161b22", ROWS = 10, STEP = 14, CELL = 11, TOP = 18

// The best hour that is light, storm-free and not too windy, or -1 when there isn't one.
export const bestHour = (periods) => periods.slice(0, 24).reduce((best, p, i) => p.avoid?.length || (best >= 0 && periods[best].score >= p.score) ? best : i, -1)
export const level = (score) => score >= 80 ? 3 : score >= 65 ? 2 : score >= 50 ? 1 : 0

// Returns SVG text built only from numbers and fixed strings, so forecast text can't get into the page through it.
export function sonarSvg(periods) {
  const scores = periods.slice(0, 24).map((p) => Math.min(100, Math.max(0, Number(p.score) || 0)))
  if (!scores.length) return ""
  const best = bestHour(periods), width = scores.length * STEP - (STEP - CELL), height = TOP + ROWS * STEP - (STEP - CELL)
  let cells = ""
  // Hours that are never recommended stay on the chart, but dim.
  const dim = (x) => periods[x].avoid?.length ? ' opacity=".35"' : ""
  scores.forEach((score, x) => {
    const filled = Math.round(score / 10)
    for (let y = 0; y < ROWS; y++) {
      const lit = ROWS - y <= filled
      cells += `<rect x="${x * STEP}" y="${TOP + y * STEP}" width="${CELL}" height="${CELL}" rx="2" fill="${lit ? GREENS[level(score)] : EMPTY}"${lit ? dim(x) : ""}/>`
    }
  })
  // Kept inside the frame when the best hour is the first or last one.
  const mark = Math.min(width - 11, Math.max(11, best * STEP + CELL / 2))
  const fish = best < 0 ? "" : `<text x="${mark}" y="11" text-anchor="middle" fill="${GREENS[3]}" font-family="ui-monospace, monospace" font-size="11" font-weight="700">&gt;&lt;&gt;</text>`
  return `<svg viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">${cells}${fish}<rect class="sweep" x="0" y="${TOP}" width="2" height="${height - TOP}" fill="${GREENS[3]}"/></svg>`
}

export function draw(doc, periods, time) {
  const hours = periods.slice(0, 24), box = doc.getElementById("sonar")
  box.hidden = !hours.length
  if (!hours.length) return
  const best = hours[bestHour(hours)]
  const screen = doc.getElementById("sonar-screen")
  screen.innerHTML = sonarSvg(hours)
  screen.setAttribute("aria-label", `Planning scores for the next ${hours.length} hours. ${best ? `Best is ${time(best.startTime)}, ${best.score} out of 100.` : "No suitable daylight hour."}`)
  doc.getElementById("sonar-best").textContent = best ? `Best ${time(best.startTime)} · ${best.score}` : "No suitable hour"
  doc.getElementById("sonar-axis").replaceChildren(...[hours[0], hours[Math.floor(hours.length / 2)], hours.at(-1)].map((p) => {
    const mark = doc.createElement("span"); mark.textContent = time(p.startTime); return mark
  }))
}
