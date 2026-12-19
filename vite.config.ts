import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { offlineShell } from './pwa/buildWorker.ts'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), offlineShell()],
})
