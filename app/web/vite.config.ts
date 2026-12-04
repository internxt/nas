import path from 'node:path';
import react from '@vitejs/plugin-react';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  // Relative asset URLs: on Synology the page is served under DSM's proxy path.
  base: './',
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss(path.join(import.meta.dirname, 'tailwind.config.ts')), autoprefixer()],
    },
  },
  build: {
    outDir: path.join(import.meta.dirname, '..', 'dist', 'public'),
    emptyOutDir: true,
  },
  server: {
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 8080}` },
  },
});
