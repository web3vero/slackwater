import { expect, test } from "bun:test"
import { fillSurf, LEVEL, QUIET, start } from "./waves.js"

test("surf noise stays within range and is centered, so it can't clip or thump", () => {
  const s = fillSurf(new Float32Array(48_000 * 7))
  let peak = 0, sum = 0
  for (const v of s) { peak = Math.max(peak, Math.abs(v)); sum += v }
  expect(peak).toBeGreaterThan(0.1)
  expect(peak).toBeLessThan(1)
  expect(Math.abs(sum / s.length)).toBeLessThan(0.05)
  expect(QUIET).toBeLessThan(LEVEL)
})
test("off, on, off keeps the full fade before resting", async () => {
  const node = (): any => ({ gain: { value: 0, setTargetAtTime() {} }, frequency: {}, playbackRate: {}, connect: (n: any) => n, start() {} })
  let rests = 0
  class Fake { sampleRate = 100; currentTime = 0; destination = {}; createGain = node; createBufferSource = node; createBiquadFilter = node; createOscillator = node
    createBuffer = () => ({ getChannelData: () => new Float32Array(10) }); async resume() {} suspend() { rests++ } }
  let press = async () => {}
  const button = { setAttribute() {}, addEventListener: (_: string, f: any) => { press = f } }
  start({ getElementById: (id: string) => id === "waves" ? button : id === "waterline" ? { classList: { toggle() {} } } : null } as any, Fake as any)
  await press(); await press(); await Bun.sleep(1500); await press(); await press()
  await Bun.sleep(1300); expect(rests).toBe(0)   // the first timer would have fired by now
  await Bun.sleep(1500); expect(rests).toBe(1)
})
