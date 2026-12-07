import { defineConfig } from 'vite'
import { resolve } from 'node:path'

// Marketing site — served at the domain root (/) behind CloudFront. The app lives at /app.
// Multi-page: each segment landing is <segment>/index.html, served at /<segment> by the hosting
// CloudFront Function (extension-less URI → /<segment>/index.html).
export default defineConfig({
  root: __dirname,
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        'tornei-giovanili': resolve(__dirname, 'tornei-giovanili/index.html'),
        'tornei-rugby': resolve(__dirname, 'tornei-rugby/index.html'),
      },
    },
  },
})
