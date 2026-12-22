import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

export default defineConfig(({ command }) => ({
  plugins: [react()],
  define: {
    // The version shown in the footer comes from the build.
    __APP_VERSION__: JSON.stringify(pkg.version),
    // A build carries React's production build whatever NODE_ENV the shell that runs it has: the
    // development build of React and the design system draws the page about twice as slowly.
    ...(command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {}),
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/public': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/ingest': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
}));
