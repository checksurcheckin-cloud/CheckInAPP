import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Jetons aux valeurs de DESIGN.md pour le web-manager seulement (voir
    // src/theme/tokens.ts) ; les apps mobiles gardent les jetons partagés.
    alias: [
      { find: /^@horaires\/ui-tokens$/, replacement: fileURLToPath(new URL('./src/theme/tokens.ts', import.meta.url)) },
    ],
  },
  server: { port: 5173 },
});
