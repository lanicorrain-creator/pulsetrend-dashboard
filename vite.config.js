import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Use relative paths so Electron can load files from disk
  base: process.env.ELECTRON === 'true' ? './' : '/',
})
