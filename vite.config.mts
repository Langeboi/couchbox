import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { outDir: 'dist', emptyOutDir: true },
  // public/ only holds sample art for the browser preview. The app doesn't ship it.
  publicDir: process.env.TAURI_ENV_PLATFORM ? false : 'public',
});
