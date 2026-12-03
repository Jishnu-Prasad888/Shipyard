import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [react()],
  // Keep Rust errors visible in `tauri dev`.
  clearScreen: false,
  // Tauri expects a fixed port.
  server: {
    port: 6060,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] }
  },
  root: path.join(__dirname, 'src/app'),
  build: {
    outDir: path.join(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: process.env.TAURI_ENV_PLATFORM == 'windows' ? 'chrome105' : 'safari15',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 2500
  },
  resolve: {
    alias: { '@': path.join(__dirname, 'src/app') }
  },
  test: {
    root: __dirname,
    include: ['src/**/*.test.ts']
  }
})
