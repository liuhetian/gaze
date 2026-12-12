import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 纯静态站点：相对路径部署，任何静态服务器、任何子路径都能直接托管。
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  server: { host: '0.0.0.0', port: 8790 },
  preview: { host: '0.0.0.0', port: 8790 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
