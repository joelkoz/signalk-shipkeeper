import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync } from 'node:fs'
import { resolve } from 'node:path'

// The server serves `public/` at /signalk-shipkeeper/, so a production build
// carries that base. The dev server proxies to a Signal K server on one origin,
// so session cookies behave as they do in production.
//
// The admin Webapps page loads `signalk.appIcon` from the served root, so the
// build copies `assets/` into `public/` as well.
const copyAssets = {
  name: 'copy-package-assets',
  closeBundle() {
    cpSync(resolve(import.meta.dirname, 'assets'), resolve(import.meta.dirname, 'public/assets'), { recursive: true })
  }
}

const target = process.env.SK_SERVER ?? 'http://localhost:3000'

export default defineConfig(({ command }) => ({
  root: 'web',
  base: command === 'build' ? '/signalk-shipkeeper/' : '/',
  plugins: [react(), copyAssets],
  // Stated in the README. A chart plotter's browser is often years old.
  build: {
    outDir: '../public', emptyOutDir: true,
    // The other three are for a chart plotter (D126).
    rollupOptions: { input: ['index', 'panel', 'panel-count', 'panel-window'].map((page) => resolve(import.meta.dirname, `web/${page}.html`)) },
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']
  },
  server: {
    proxy: {
      '/signalk': { target, ws: true },
      '/plugins': target,
      // Its login page.
      '/admin': target,
      '/skServer': target
    }
  }
}))
