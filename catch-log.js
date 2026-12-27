// A private catch log. Entries live only in this browser's storage; nothing is ever sent to the server,
// so the public page stays read-only.
const HOUR = 3_600_000, LOG = "slackwater.catches", PLAN = "slackwater.plan"

export const cleanEntry = ({ at, caught, count, notes, score }) => {
  const time = Date.parse(at), number = Math.trunc(Number(count))
  if (Number.isNaN(time)) return null
  return {
    at: new Date(time).toISOString(),
    caught: String(caught ?? "").trim().slice(0, 80),
    count: Number.isFinite(number) ? Math.min(Math.max(number, 0), 999) : 0,
    notes: String(notes ?? "").trim().slice(0, 300),
    score: Number.isFinite(score) ? score : null,
  }
}

// Storage can be blocked, full or edited by hand, so reading never throws and bad entries are skipped.
export function readLog(store) {
  try {
    const saved = JSON.parse(store.getItem(LOG) ?? "[]")
    return Array.isArray(saved) ? saved.map((e) => e && cleanEntry(e)).filter(Boolean) : []
  } catch { return [] }
}
export const writeLog = (store, entries) => store.setItem(LOG, JSON.stringify(entries))
export const addEntry = (entries, entry) => [entry, ...entries].sort((a, b) => b.at.localeCompare(a.at))

// The follow-up: a window the visitor put on their calendar, once its hour is over.
export function readPlan(store) {
  try {
    const plan = JSON.parse(store.getItem(PLAN) ?? "null"), start = Date.parse(plan?.start)
    return Number.isNaN(start) ? null : { start: new Date(start).toISOString(), score: Number.isFinite(plan.score) ? plan.score : null }
  } catch { return null }
}
// The calendar event links back with its own window, so the question also works on a different device.
export function planFromLink(hash) {
  const match = /^#log-(\d{10})-(\d{1,3})$/.exec(hash)
  return match ? { start: new Date(match[1] * 1000).toISOString(), score: Math.min(Number(match[2]), 100) } : null
}
// A catch logged from an hour before the window to four hours after its start answers the question.
export const answers = (plan, at) => { const late = Date.parse(at) - Date.parse(plan.start); return late >= -HOUR && late <= 4 * HOUR }
export const isDue = (plan, now = Date.now()) => !!plan && Date.parse(plan.start) + HOUR <= now

export function toCsv(entries) {
  // A leading = + - or @ would run as a formula in a spreadsheet, so those cells start with a quote mark.
  const cell = (v) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`
  return [["When", "Caught", "How many", "Notes", "Slackwater score"], ...entries.map((e) => [e.at, e.caught, e.count, e.notes, e.score])]
    .map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
}

export function start(doc, store) {
  const el = (id) => doc.getElementById(id)
  const show = (iso) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso))
  // The date box has no time zone of its own, so it is filled and read in the visitor's local time.
  const forBox = (iso) => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }
  const same = (a) => (b) => JSON.stringify(a) === JSON.stringify(b)
  let entries = readLog(store), typed = false

  const save = (next) => {
    try { writeLog(store, next); entries = next; draw(); return true }
    catch { el("catch-status").textContent = "This browser wouldn't save it. Storage is full or blocked, which is common in private windows."; return false }
  }
  function draw() {
    const list = el("catch-list")
    list.replaceChildren(...entries.map((entry) => {
      const row = doc.createElement("li"), what = doc.createElement("span"), remove = doc.createElement("button")
      what.textContent = [show(entry.at), entry.count ? `${entry.count} × ${entry.caught || "fish"}` : entry.caught || "Nothing caught", entry.notes, entry.score == null ? "" : `score was ${entry.score}`].filter(Boolean).join(" · ")
      remove.type = "button"; remove.textContent = "Remove"; remove.setAttribute("aria-label", `Remove ${show(entry.at)}`)
      remove.addEventListener("click", () => { 
        if (!doc.defaultView.confirm("Remove this entry?")) return
        // Work from what's stored now: another tab may have saved something since this list was drawn.
        const now = readLog(store), i = now.findIndex(same(entry))
        save(i < 0 ? now : now.toSpliced(i, 1))
      })
      row.append(what, remove); return row
    }))
    el("catch-export").hidden = !entries.length
  }
  function followUp() {
    const plan = readPlan(store), due = isDue(plan)
    el("catch-ask").hidden = !due
    if (due) { el("catch-question").textContent = `How did ${show(plan.start)} go? Log it here, even if nothing bit.`; el("catch-log").open = true }
    if (!typed) el("catch-at").value = forBox(due ? plan.start : new Date().toISOString())
  }
  const forget = () => { try { store.removeItem(PLAN) } catch {} }

  // Adding a window to the calendar is what asks for the follow-up.
  el("calendar").querySelector("a").addEventListener("click", () => {
    const { start: at, score } = el("calendar").dataset
    try { if (at) store.setItem(PLAN, JSON.stringify({ start: at, score: Number(score) })) } catch {}
  })
  el("catch-form").addEventListener("submit", (event) => {
    event.preventDefault()
    const plan = readPlan(store), box = el("catch-at").value
    // An untouched box means the window itself. Re-reading it would be an hour off when clocks go back.
    const at = isDue(plan) && box === forBox(plan.start) ? plan.start : box
    const answersPlan = isDue(plan) && answers(plan, at)
    const entry = cleanEntry({ at, caught: el("catch-what").value, count: el("catch-count").value, notes: el("catch-notes").value, score: answersPlan ? plan.score : null })
    if (!entry) { el("catch-status").textContent = "Pick a date and time first."; return }
    if (!save(addEntry(readLog(store), entry))) return
    if (answersPlan) forget()
    event.target.reset(); typed = false; followUp(); el("catch-status").textContent = "Saved in this browser."
  })
  el("catch-export").addEventListener("click", () => {
    const link = doc.createElement("a"), url = URL.createObjectURL(new Blob([toCsv(entries)], { type: "text/csv" }))
    link.href = url; link.download = "slackwater-catches.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  el("catch-form").addEventListener("input", () => { typed = true })
  el("catch-skip").addEventListener("click", () => { forget(); typed = false; followUp() })
  // Keep up with other tabs, and ask when someone comes back to a page left open.
  doc.defaultView.addEventListener("storage", () => { entries = readLog(store); draw(); followUp() })
  doc.addEventListener("visibilitychange", () => { if (!doc.hidden) followUp() })

  const view = doc.defaultView
  function openLink() {
    const link = planFromLink(view.location.hash)
    if (link) {
      try { store.setItem(PLAN, JSON.stringify(link)) } catch {}
      view.history.replaceState(null, "", view.location.pathname)  // so a reload doesn't ask again
      el("catch-log").open = true
    }
    followUp()
    if (link) el("catch-log").scrollIntoView()
  }
  view.addEventListener("hashchange", openLink)  // the link was followed in a tab already on this page
  draw(); openLink()
}
