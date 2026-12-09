import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative base + HashRouter: works on GitHub Pages under /<repo>/ with no 404 tricks.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { fs: { allow: ['..'] } },
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
})
