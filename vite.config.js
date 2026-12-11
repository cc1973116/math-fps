import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  // GitHub Pages serves the site at https://<user>.github.io/math-fps/
  base: process.env.VITE_BASE ?? '/math-fps/',
  plugins: [tailwindcss()],
  resolve: {
    alias: {
      // Game rules shared with the Supabase Edge Function (server-side replay).
      '@game': fileURLToPath(new URL('./supabase/functions/_shared/game', import.meta.url)),
    },
  },
  build: {
    chunkSizeWarningLimit: 800, // three.js is ~550 kB on its own
    rolldownOptions: {
      // Two pages: the game and the teacher area.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        teacher: fileURLToPath(new URL('./teacher.html', import.meta.url)),
      },
    },
  },
  test: {
    include: ['tests/**/*.test.js'],
  },
});
