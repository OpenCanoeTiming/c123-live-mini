import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

export default defineConfig(({ command }) => {
  // A build carries React's production build whatever NODE_ENV the shell that runs it has: the
  // development build of React draws the page about twice as slowly. The React plugin and the
  // bundler both read the variable, so it is set before either does.
  if (command === 'build') process.env.NODE_ENV = 'production';
  return {
    plugins: [react()],
    // The version shown in the footer comes from the build.
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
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
  };
});
