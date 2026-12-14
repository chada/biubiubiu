import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  // The wizard reads its static shell via the production ASSETS hostname.
  server: { allowedHosts: ['biubiubiu.app'] },
  publicDir: 'dist',
  plugins: [cloudflare({ types: { generate: false } })],
});
