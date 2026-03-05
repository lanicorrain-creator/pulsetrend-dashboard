import { useState } from 'react'
import { Key, X, Eye, EyeOff } from 'lucide-react'

export default function ApiKeyModal({ onSave, onSkip }) {
  const [apiKey, setApiKey]       = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [showKey, setShowKey]     = useState(false)
  const [showSec, setShowSec]     = useState(false)

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
      <div className="bg-[#141414] border border-[#222] rounded-2xl w-full max-w-md p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-[#05a70a22] flex items-center justify-center">
            <Key size={20} className="text-[#05a70a]" />
          </div>
          <div>
            <h2 className="text-white font-bold text-lg">Connect Bybit</h2>
            <p className="text-[#555] text-sm">Optional — market data works without a key</p>
          </div>
        </div>

        <div className="space-y-4 mb-6">
          <div>
            <label className="block text-[#888] text-xs mb-1.5 uppercase tracking-wider">API Key</label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                placeholder="Paste your Bybit API key..."
                className="w-full bg-[#0d0d0d] border border-[#222] rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#05a70a] transition-colors pr-10"
              />
              <button onClick={() => setShowKey(v => !v)} className="absolute right-3 top-3.5 text-[#555] hover:text-white">
                {showKey ? <EyeOff size={15}/> : <Eye size={15}/>}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[#888] text-xs mb-1.5 uppercase tracking-wider">API Secret</label>
            <div className="relative">
              <input
                type={showSec ? 'text' : 'password'}
                value={apiSecret}
                onChange={e => setApiSecret(e.target.value)}
                placeholder="Paste your Bybit API secret..."
                className="w-full bg-[#0d0d0d] border border-[#222] rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-[#05a70a] transition-colors pr-10"
              />
              <button onClick={() => setShowSec(v => !v)} className="absolute right-3 top-3.5 text-[#555] hover:text-white">
                {showSec ? <EyeOff size={15}/> : <Eye size={15}/>}
              </button>
            </div>
          </div>
        </div>

        <div className="bg-[#0d0d0d] rounded-xl p-3 mb-3 border border-[#1a1a1a]">
          <p className="text-[#555] text-xs">🔒 Keys are stored only in your browser's local storage and never sent to any server other than Bybit.</p>
        </div>


        <div className="flex gap-3">
          <button
            onClick={() => onSave(apiKey.trim(), apiSecret.trim())}
            className="flex-1 bg-[#05a70a] hover:bg-[#06c40c] text-white font-semibold py-3 rounded-xl transition-colors text-sm"
          >
            Connect
          </button>
          <button
            onClick={onSkip}
            className="flex-1 bg-[#1a1a1a] hover:bg-[#222] text-[#888] font-semibold py-3 rounded-xl transition-colors text-sm"
          >
            Skip — Use Public Data
          </button>
        </div>
      </div>
    </div>
  )
}
