import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
