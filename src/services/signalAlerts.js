export const SIGNAL_GLOW_WINDOW_MS = 5 * 60 * 1000

export const SIGNAL_SOUND_PATTERNS = Object.freeze({
  green: Object.freeze([
    Object.freeze({ frequency: 523.25, offset: 0, duration: 0.09, wave: 'sine', volume: 0.11 }),
    Object.freeze({ frequency: 783.99, offset: 0.1, duration: 0.16, wave: 'sine', volume: 0.13 }),
  ]),
  red: Object.freeze([
    Object.freeze({ frequency: 392, offset: 0, duration: 0.11, wave: 'sawtooth', volume: 0.075 }),
    Object.freeze({ frequency: 196, offset: 0.12, duration: 0.18, wave: 'sawtooth', volume: 0.065 }),
  ]),
  amber: Object.freeze([
    Object.freeze({ frequency: 659.25, offset: 0, duration: 0.08, wave: 'triangle', volume: 0.1 }),
    Object.freeze({ frequency: 659.25, offset: 0.14, duration: 0.08, wave: 'triangle', volume: 0.1 }),
  ]),
})

export function signalTimeMs(signal) {
  const time = Number(signal?.time)
  if (!Number.isFinite(time)) return null
  return time < 1e12 ? time * 1000 : time
}

export function getSignalAlertType(signal) {
  const label = String(signal?.label || '').toUpperCase()
  if (label.includes('LONG')) return 'green'
  if (label.includes('SHORT')) return 'red'
  return 'amber'
}

export function isSignalGlowActive(signal, now = Date.now()) {
  const time = signalTimeMs(signal)
  if (time == null) return false
  const age = now - time
  return age >= 0 && age < SIGNAL_GLOW_WINDOW_MS
}

export function getSignalKey(symbol, signal) {
  const time = signalTimeMs(signal)
  if (!symbol || time == null) return null
  return `${symbol}-${String(signal?.label || '')}-${time}`
}

export function resolveAudioContext(currentContext, AudioContextClass) {
  if (currentContext && currentContext.state !== 'closed') return currentContext
  if (!AudioContextClass) return null
  return new AudioContextClass()
}

export function scheduleSignalSound(context, type, startAt = context.currentTime) {
  const pattern = SIGNAL_SOUND_PATTERNS[type] || SIGNAL_SOUND_PATTERNS.amber
  let endAt = startAt

  for (const note of pattern) {
    const noteStart = startAt + note.offset
    const noteEnd = noteStart + note.duration
    const oscillator = context.createOscillator()
    const gain = context.createGain()

    oscillator.type = note.wave
    oscillator.frequency.setValueAtTime(note.frequency, noteStart)
    gain.gain.setValueAtTime(0.0001, noteStart)
    gain.gain.exponentialRampToValueAtTime(note.volume, noteStart + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(noteStart)
    oscillator.stop(noteEnd + 0.01)
    endAt = Math.max(endAt, noteEnd)
  }

  return endAt
}
