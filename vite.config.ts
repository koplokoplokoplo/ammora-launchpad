import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages serves the repo at /ammora-launchpad/; Vercel serves it at the
// domain root, so the base is '/' there (Vercel sets the VERCEL env var).
export default defineConfig({
  plugins: [react()],
  base: process.env.VERCEL ? '/' : '/ammora-launchpad/',
  build: {
    outDir: 'docs',
    emptyOutDir: true,
  },
})
