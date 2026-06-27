import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      // HMR configuration that handles production builds and dynamic sandbox protocols gracefully
      hmr: process.env.DISABLE_HMR === 'true' || process.env.NODE_ENV === 'production'
        ? false
        : {
            host: 'localhost',
            port: 3000,
            protocol: 'ws',
            overlay: false, // Prevents full-screen crash overlay popups in developer browser views
          },
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
