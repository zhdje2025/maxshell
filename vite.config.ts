import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    target: ['safari16', 'es2021'],
    rollupOptions: {
      output: {
        manualChunks: { terminal: ['@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search'] },
      },
    },
  },
})
