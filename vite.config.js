import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { translateInterfaceText } from './scripts/i18n/compiler.js';

export default defineConfig({
  plugins: [
    translateInterfaceText({
      root: import.meta.dirname,
      runtime: path.resolve(import.meta.dirname, 'src/lib/i18n.js'),
    }),
    react(),
  ],
  base: '/',
  build: {
    outDir: 'dist',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'dnd-kit',
              test: /node_modules[\\/]@dnd-kit[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  worker: {
    format: 'es'
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src')
    }
  },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        secure: false,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        ws: true,
        secure: false,
      },
      '/media': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
