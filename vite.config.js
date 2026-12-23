import { defineConfig } from 'vite';

const apiPaths = [
  '/auth',
  '/profile',
  '/api',
  '/health',
  '/mcp',
  '/restaurants'
];

export default defineConfig({
  root: 'web',
  server: {
    proxy: Object.fromEntries(
      apiPaths.map((path) => [path, 'http://127.0.0.1:3000'])
    )
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
