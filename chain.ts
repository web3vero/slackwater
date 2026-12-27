import { createHash } from "node:crypto"
import { open, rename, rm, stat } from "node:fs/promises"

// Each record's hash covers the previous hash, so editing or removing an earlier
// run breaks every later hash. Dropping the newest runs is not detectable here.
export type Run = { sequence: number; previous: string; body: Record<string, unknown>; hash: string }

const FILE = process.env.RUNS_FILE ?? new URL("./runs.jsonl", import.meta.url).pathname

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

const hashRun = (sequence: number, previous: string, body: unknown) =>
  sha256(`${sequence}\n${previous}\n${JSON.stringify(body)}`)

export async function readRuns(file = FILE): Promise<Run[]> {
  const f = Bun.file(file)
  if (!(await f.exists())) return []
  return (await f.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Run)
}

export function chainIsIntact(runs: Run[]): boolean {
  let previous = "GENESIS"
  return runs.every((run, i) => {
    const ok = run.sequence === i + 1 && run.previous === previous && run.hash === hashRun(run.sequence, previous, run.body)
    previous = run.hash
    return ok
  })
}

// Only one writer at a time, so a manual run can't collide with the scheduled one.
async function withLock<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  for (let tries = 0; ; tries++) {
    try {
      await (await open(lock, "wx")).close()
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      // A crashed run may leave its lock behind; appends take milliseconds.
      const age = Date.now() - (await stat(lock).catch(() => null))?.mtimeMs!
      if (age > 60_000) await rm(lock, { force: true })
      else if (tries >= 200) throw new Error("Run history is locked")
      else await Bun.sleep(25)
    }
  }
  try {
    return await work()
  } finally {
    await rm(lock, { force: true })
  }
}

export async function appendRun(body: Record<string, unknown>, file = FILE): Promise<Run> {
  return withLock(file, async () => {
  const runs = await readRuns(file)
  // Refuse to extend a broken chain; that would hide the break.
  if (!chainIsIntact(runs)) throw new Error("Run history failed its hash check")
  const sequence = runs.length + 1
  const previous = runs.at(-1)?.hash ?? "GENESIS"
  const run = { sequence, previous, body, hash: hashRun(sequence, previous, body) }
  // Write a full copy, then swap it in, so a crash can't leave half a line.
  await Bun.write(`${file}.tmp`, [...runs, run].map((r) => JSON.stringify(r) + "\n").join(""))
  await rename(`${file}.tmp`, file)
  return run
  })
}
