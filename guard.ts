// The page is one file with inline script and style, so CSP must allow inline.
export const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  // Unlisted: reachable by link, but asks search engines not to index it.
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
}

// One fixed-window counter for all callers. A per-visitor limit would have to
// trust a forwarded IP header, which a caller could fake.
export function limiter(max: number, windowMs: number, clock = Date.now) {
  let start = clock()
  let used = 0
  return () => {
    if (clock() - start >= windowMs) { start = clock(); used = 0 }
    return ++used <= max
  }
}

// Reuses a result for ttlMs and shares one in-flight request. Failures are kept for a
// shorter time, so visitors can't hammer a source that is already struggling.
export function cached<T>(ttlMs: number, load: () => Promise<T>, failMs = 60_000) {
  let value: Promise<T> | null = null
  let expires = 0
  return () => {
    if (!value || Date.now() >= expires) {
      expires = Date.now() + ttlMs
      const next: Promise<T> = load().catch((error) => { if (value === next) expires = Date.now() + failMs; throw error })
      value = next
    }
    return value
  }
}

// Runs a command and returns its output, never waiting past the limit. Killing only the command isn't
// enough: anything it started could still hold the output open, so stop reading as well.
export async function runLimited(command: string[], limitMs: number): Promise<string> {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "ignore" })
  const reader = child.stdout.getReader(), decoder = new TextDecoder()
  let text = "", late = false
  const timer = setTimeout(() => { late = true; child.kill("SIGKILL"); void reader.cancel().catch(() => {}) }, limitMs)
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) text += decoder.decode(part.value, { stream: true })
    const code = await child.exited
    if (late) throw new Error("command timed out")
    if (code !== 0) throw new Error("command failed")
    return text
  } finally { clearTimeout(timer) }
}
