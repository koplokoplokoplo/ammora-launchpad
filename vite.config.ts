import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages serves the repo at /ammora-launchpad/
export default defineConfig({
  plugins: [react()],
  base: '/ammora-launchpad/',
  build: {
    outDir: 'docs',
    emptyOutDir: true,
  },
})
