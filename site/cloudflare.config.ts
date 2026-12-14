import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'biubiubiu-site',
    compatibilityDate: '2026-09-01',
    entrypoint: './worker.js',
    domains: ['biubiubiu.app'],
    workersDev: false,
    previewUrls: false,
    env: { ASSETS: bindings.assets() },
    assets: {
      runWorkerFirst: ['/video/*', '/deploy', '/deploy/*'],
      notFoundHandling: '404-page',
      htmlHandling: 'auto-trailing-slash',
    },
  },
});
