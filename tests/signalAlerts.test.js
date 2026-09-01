import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getSignalAlertType,
  getSignalKey,
  isSignalGlowActive,
  resolveAudioContext,
  scheduleSignalSound,
  SIGNAL_SOUND_PATTERNS,
  signalTimeMs,
} from '../src/services/signalAlerts.js'

test('maps CoinCard signal labels to the matching glow and sound type', () => {
  assert.equal(getSignalAlertType({ label: 'LONG' }), 'green')
  assert.equal(getSignalAlertType({ label: 'SHORT' }), 'red')
  assert.equal(getSignalAlertType({ label: 'TAKE PROFIT' }), 'amber')
  assert.equal(getSignalAlertType({ label: 'other' }), 'amber')
})

test('uses the same five-minute validity window for sounds and glows', () => {
  const now = 2_000_000_000_000
  assert.equal(isSignalGlowActive({ time: now - 299_999 }, now), true)
  assert.equal(isSignalGlowActive({ time: now - 300_000 }, now), false)
  assert.equal(isSignalGlowActive({ time: now + 1 }, now), false)
  assert.equal(isSignalGlowActive(null, now), false)
})

test('normalizes second timestamps when building duplicate-protection keys', () => {
  assert.equal(signalTimeMs({ time: 1_700_000_000 }), 1_700_000_000_000)
  assert.equal(signalTimeMs({ time: 1_700_000_000_000 }), 1_700_000_000_000)
  assert.equal(getSignalKey('BTCUSDT', { label: 'LONG', time: 1_700_000_000 }), 'BTCUSDT-LONG-1700000000000')
})

test('green, red, and amber use distinct melodic patterns', () => {
  const signatures = Object.values(SIGNAL_SOUND_PATTERNS).map(pattern =>
    pattern.map(note => `${note.frequency}:${note.offset}:${note.wave}`).join('|'),
  )
  assert.equal(new Set(signatures).size, 3)
  assert.ok(SIGNAL_SOUND_PATTERNS.green[1].frequency > SIGNAL_SOUND_PATTERNS.green[0].frequency)
  assert.ok(SIGNAL_SOUND_PATTERNS.red[1].frequency < SIGNAL_SOUND_PATTERNS.red[0].frequency)
  assert.equal(SIGNAL_SOUND_PATTERNS.amber[0].frequency, SIGNAL_SOUND_PATTERNS.amber[1].frequency)
})

test('creates an audio context when none exists and reuses an open context', () => {
  let creations = 0
  class FakeAudioContext {
    constructor() {
      creations += 1
      this.state = 'suspended'
    }
  }

  const created = resolveAudioContext(null, FakeAudioContext)
  assert.ok(created instanceof FakeAudioContext)
  assert.equal(resolveAudioContext(created, FakeAudioContext), created)
  assert.equal(creations, 1)

  created.state = 'closed'
  assert.notEqual(resolveAudioContext(created, FakeAudioContext), created)
  assert.equal(creations, 2)
})

test('schedules every note and reports when a cue ends', () => {
  const starts = []
  const stops = []
  const context = {
    currentTime: 1,
    destination: {},
    createOscillator() {
      return {
        frequency: { setValueAtTime() {} },
        connect() {},
        start(time) { starts.push(time) },
        stop(time) { stops.push(time) },
      }
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      }
    },
  }

  const endAt = scheduleSignalSound(context, 'green', 2)
  assert.deepEqual(starts, [2, 2.1])
  assert.equal(stops.length, 2)
  assert.ok(Math.abs(endAt - 2.26) < Number.EPSILON * 4)
})
