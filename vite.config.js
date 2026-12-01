import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import process from 'node:process'
import JavaScriptObfuscator from 'javascript-obfuscator'

// Post-build obfuscation plugin — only runs for Electron builds
function obfuscatorPlugin() {
  return {
    name: 'obfuscator',
    closeBundle() {
      if (process.env.ELECTRON !== 'true') return
      if (process.env.SKIP_OBFUSCATION === 'true') return
      const distDir = path.resolve('desktop-dist/assets')
      if (!fs.existsSync(distDir)) return
      const files = fs.readdirSync(distDir).filter(f => f.endsWith('.js') && !f.includes('worker'))
      for (const file of files) {
        const filePath = path.join(distDir, file)
        const code = fs.readFileSync(filePath, 'utf8')
        const result = JavaScriptObfuscator.obfuscate(code, {
          compact: true,
          controlFlowFlattening: false,      // keep it fast
          deadCodeInjection: false,
          debugProtection: false,
          disableConsoleOutput: false,
          identifierNamesGenerator: 'hexadecimal',
          renameGlobals: false,
          selfDefending: false,
          stringArray: true,
          stringArrayEncoding: ['base64'],
          stringArrayThreshold: 0.75,
          transformObjectKeys: false,
          unicodeEscapeSequence: false,
        })
        fs.writeFileSync(filePath, result.getObfuscatedCode(), 'utf8')
        console.log(`[obfuscate] ${file}`)
      }
    }
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), obfuscatorPlugin()],
  // Use relative paths so Electron can load files from disk
  base: process.env.ELECTRON === 'true' ? './' : '/',
  build: {
    outDir: process.env.ELECTRON === 'true' ? 'desktop-dist' : 'dist',
  },
  server: {
    watch: {
      ignored: ['**/release/**', '**/dist/**', '**/desktop-dist/**', '**/Mac-Applications/**', '**/.claude-data/**'],
    },
    hmr: {
      clientPort: 443,
      protocol: 'wss',
    },
  },
})
