import { useState, useEffect } from 'react'
import { T } from '../i18n'

const LICENCE_URL = 'http://178.104.16.12:3005'
const STORAGE_KEY = 'beta_access'

export function checkBetaAccess() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!stored?.code || !stored?.expires) return false
    // Quick local expiry check (server is authoritative on next open)
    const now = new Date()
    const expiry = new Date(stored.expires + 'T23:59:59')
    return now <= expiry
  } catch {
    return false
  }
}

export default function BetaGate({ onAccessGranted }) {
  const [lang] = useState(() => localStorage.getItem('lang') || 'en')
  const t = T[lang] || T.en
  const [input, setInput] = useState('')
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  const [expiryWarning, setExpiryWarning] = useState(null)

  // On mount — if we have a stored key, re-validate against server
  useEffect(() => {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!stored?.code) return

    fetch(`${LICENCE_URL}/licence/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: stored.code }),
    })
      .then(r => r.json())
      .then(data => {
        if (data.valid) {
          // Update stored expiry in case it was renewed
          localStorage.setItem(STORAGE_KEY, JSON.stringify({ code: stored.code, expires: data.expires, grantedAt: stored.grantedAt }))
          if (data.daysLeft <= 14) setExpiryWarning(data.daysLeft)
          onAccessGranted()
        } else {
          // Key revoked or expired server-side — clear and show gate
          localStorage.removeItem(STORAGE_KEY)
          setError(data.message || t.codeExpired)
        }
      })
      .catch(() => {
        // Server unreachable — fall back to local check so offline users aren't locked out
        if (checkBetaAccess()) onAccessGranted()
      })
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const key = input.trim().toUpperCase()
    try {
      const res = await fetch(`${LICENCE_URL}/licence/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      })
      const data = await res.json()
      if (!data.valid) {
        setError(data.message || t.invalidCode)
        setLoading(false)
        return
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ code: key, expires: data.expires, grantedAt: new Date().toISOString() }))
      if (data.daysLeft <= 14) setExpiryWarning(data.daysLeft)
      setSuccess(true)
      setTimeout(() => onAccessGranted(), 800)
    } catch {
      setError('Could not reach licence server. Check your internet connection.')
    }
    setLoading(false)
  }

  return (
    <div className="fixed inset-0 bg-[#080808] flex items-center justify-center z-[9999] px-4">
      {/* Background glow */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full bg-[#7c3aed08] blur-3xl" />
      </div>

      <div className="relative w-full max-w-sm">
        {/* Logo / header */}
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2 mb-3">
            <span className="text-3xl">👧</span>
            <span className="text-white font-bold text-2xl tracking-tight">PulseTrend</span>
          </div>
          <p className="text-[#555] text-sm">{t.betaAccess}</p>
        </div>

        {/* Card */}
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-2xl p-6 shadow-2xl">
          <p className="text-[#444] text-[11px] uppercase tracking-wider font-bold mb-1">{t.betaCode}</p>
          <p className="text-[#666] text-xs mb-5">{t.betaCodeInstr}</p>

          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="text"
              value={input}
              onChange={e => { setInput(e.target.value); setError(null) }}
              placeholder={t.betaPlaceholder}
              autoFocus
              spellCheck={false}
              className="w-full bg-[#111] border border-[#222] focus:border-[#7c3aed66] rounded-xl px-4 py-3 text-white text-sm font-mono outline-none transition-colors placeholder-[#333] tracking-widest uppercase"
            />

            {error && (
              <div className="flex items-center gap-2 text-[#ff4444] text-xs bg-[#ff000011] border border-[#ff000022] rounded-lg px-3 py-2">
                <span className="text-base leading-none">✕</span>
                {error}
              </div>
            )}

            {expiryWarning !== null && (
              <div className="flex items-center gap-2 text-[#f59e0b] text-xs bg-[#f59e0b11] border border-[#f59e0b22] rounded-lg px-3 py-2">
                <span className="text-base leading-none">⚠</span>
                Your licence expires in {expiryWarning} day{expiryWarning !== 1 ? 's' : ''}. Contact Lanicor to renew.
              </div>
            )}

            {success && (
              <div className="flex items-center gap-2 text-[#05a70a] text-xs bg-[#05a70a11] border border-[#05a70a22] rounded-lg px-3 py-2">
                <span className="text-base leading-none">✓</span>
                {t.accessGranted}
              </div>
            )}

            <button
              type="submit"
              disabled={!input.trim() || success || loading}
              className="w-full py-3 rounded-xl bg-[#7c3aed] hover:bg-[#6d28d9] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-sm transition-colors"
            >
              {loading ? 'Validating...' : success ? t.unlocking : t.enterBeta}
            </button>
          </form>

          <p className="text-[#333] text-[10px] text-center mt-4">
            {t.betaNoCode}
          </p>
        </div>

        {/* Expiry notice */}
        <p className="text-[#2a2a2a] text-[10px] text-center mt-4">
          {t.betaExpiry}
        </p>
      </div>
    </div>
  )
}
