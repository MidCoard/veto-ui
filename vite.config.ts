import { defineConfig } from 'vite';
import vueJsx from '@vitejs/plugin-vue-jsx';
import { readFileSync, readdirSync } from 'node:fs';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vueJsx({ enableObjectSlots: false }), {
    name: 'focess-ui-notices',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/focess-ui.txt',
        source: readFileSync('node_modules/@focess/ui/LICENSE'),
      });
      const directory = 'node_modules/@focess/ui/dist/licenses';
      for (const name of readdirSync(directory)) {
        if (name.startsWith('focess-ui-') && name.endsWith('.txt')) {
          this.emitFile({ type: 'asset', fileName: 'licenses/' + name, source: readFileSync(directory + '/' + name) });
        }
      }
    },
  }],
  test: {
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
  server: {
    cors: { origin: ['null', /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/] },
    host: '0.0.0.0',
    port: 5177,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vue: ['vue', '@focess/ui'],
          markdown: ['remark-parse', 'remark-rehype', 'remark-gfm'],
          syntax: ['refractor'],
        },
      },
    },
  },
});
