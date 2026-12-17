import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import vike from 'vike/plugin';
import basicSsl from '@vitejs/plugin-basic-ssl';
export default defineConfig({
  plugins: [react(), vike(), basicSsl()],
  server: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
    // Local-only self-signed HTTPS keeps Secure session/CSRF cookies enabled.
    proxy: {
      '/api': { target: 'http://127.0.0.1:7240', secure: false },
    },
  },
  // The GPX worker loads on demand; prebundle its projection dependency to avoid a dev reload.
  optimizeDeps: { include: ['proj4'] },
  build: { sourcemap: false },
});
