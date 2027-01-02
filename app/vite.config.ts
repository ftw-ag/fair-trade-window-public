import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import signInHandler from './api/sign-in';

function signInApi(): Plugin {
  const middleware = (request: any, response: any, next: () => void) => {
    if (request.method !== 'POST') return next();
    Promise.resolve(signInHandler(request, response)).catch((error) => {
      if (!response.headersSent) {
        response.statusCode = 500;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ error: 'Could not verify the signature right now. Try again.' }));
      }
      console.error('[sign-in] local API error:', error instanceof Error ? error.message : error);
    });
  };
  return {
    name: 'ftw-sign-in-api',
    configureServer(server) {
      server.middlewares.use('/api/sign-in', middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/sign-in', middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), signInApi()],
  optimizeDeps: {
    exclude: ['@mysten/move-bytecode-template'],
  },
  server: {
    host: '::',
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/react/') || id.includes('/react-dom/')) return 'react-vendor';
          if (id.includes('/@mysten/')) return 'sui-vendor';
          if (id.includes('/@tanstack/react-query/')) return 'query-vendor';
          return undefined;
        },
      },
    },
  },
});
