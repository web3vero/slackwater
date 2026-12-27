// The "Ocean waves" button: soft surf and a moving waterline. Off until pressed.
// The surf is filtered noise made in the browser, so there is no sound file, no download and no paid call.
export const LEVEL = 0.16, QUIET = 0.03   // normal volume, and while the voice clip is talking

// Plain noise sounds like a radio. Mixing in a slow running average gives it the low rumble of water.
export function fillSurf(samples, random = Math.random) {
  let low = 0
  for (let i = 0; i < samples.length; i++) {
    const white = random() * 2 - 1
    low = (low + 0.03 * white) / 1.03
    samples[i] = low * 3 + white * 0.05
  }
  // Random noise has random peaks, so scale to the same loudness every time and never clip.
  let peak = 0
  for (const v of samples) peak = Math.max(peak, Math.abs(v))
  for (let i = 0; i < samples.length; i++) samples[i] *= 0.9 / (peak || 1)
  return samples
}

export function start(doc, Audio = globalThis.AudioContext) {
  const button = doc.getElementById("waves"), water = doc.getElementById("waterline"), voice = doc.getElementById("voice-audio")
  let on = false, audio, volume, rest

  function build() {
    audio = new Audio(); volume = audio.createGain(); volume.gain.value = 0; volume.connect(audio.destination)
    const noise = audio.createBuffer(1, audio.sampleRate * 7, audio.sampleRate); fillSurf(noise.getChannelData(0))
    // Two waves of different lengths drift in and out of step, so the loop never sounds like a loop.
    for (const [seconds, tone, rate] of [[9, 520, 1], [13, 900, 0.8]]) {
      const source = audio.createBufferSource(), filter = audio.createBiquadFilter(), wash = audio.createGain(), swell = audio.createOscillator(), depth = audio.createGain()
      source.buffer = noise; source.loop = true; source.playbackRate.value = rate
      filter.type = "lowpass"; filter.frequency.value = tone
      wash.gain.value = 0.55; swell.frequency.value = 1 / seconds; depth.gain.value = 0.42
      swell.connect(depth).connect(wash.gain); source.connect(filter).connect(wash).connect(volume)
      source.start(); swell.start()
    }
  }
  // Fades instead of clicking on and off, and drops under the spoken pick.
  const settle = () => volume?.gain.setTargetAtTime(!on ? 0 : voice && !voice.paused ? QUIET : LEVEL, audio.currentTime, 0.4)

  button.addEventListener("click", async () => {
    on = !on
    clearTimeout(rest)
    button.setAttribute("aria-pressed", String(on)); water.classList.toggle("moving", on)
    try {
      if (on && !audio) build()
      if (on) await audio.resume()
      settle()
      // Rest the sound engine once the fade is over, unless it is pressed again first.
      if (!on) rest = setTimeout(() => audio?.suspend(), 2500)
    } catch { audio = volume = undefined }  // No sound support: the waterline still moves.
  })
  for (const event of ["play", "pause", "ended"]) voice?.addEventListener(event, settle)
}
