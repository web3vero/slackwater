import { expect, test } from "bun:test"
import { cached, limiter } from "./guard"
import { createServer } from "./index"

test("limiter blocks past the cap and resets", () => {
  let now = 0
  const allow = limiter(2, 1000, () => now)
  expect([allow(), allow(), allow()]).toEqual([true, true, false])
  now = 1000
  expect(allow()).toBe(true)
})
test("cache shares one load and retries after a failure", async () => {
  let loads = 0
  const good = cached(1000, async () => ++loads)
  expect(await Promise.all([good(), good(), good()])).toEqual([1, 1, 1])
  let tries = 0
  const flaky = cached(1000, async () => { if (++tries === 1) throw new Error("down"); return "ok" }, 40)
  await expect(flaky()).rejects.toThrow("down")
  await expect(flaky()).rejects.toThrow("down")
  expect(tries).toBe(1)
  await Bun.sleep(60)
  expect(await flaky()).toBe("ok")
})
test("web app refuses writes and rate-limits the API", async () => {
  const server = createServer(0)
  try {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      expect((await fetch(new URL("/api/runs", server.url), { method })).status).toBe(405)
    const page = await fetch(server.url)
    expect(page.status).toBe(200)
    expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'")
    expect(page.headers.get("X-Robots-Tag")).toContain("noindex")
    const codes = await Promise.all(Array.from({ length: 130 }, async () => (await fetch(new URL("/api/runs", server.url))).status))
    expect(codes.filter((c) => c === 429)).toHaveLength(10)
  } finally { server.stop(true) }
})
