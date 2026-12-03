import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  optimizeDeps: { entries: ['index.html'], include: ['fflate'] },
  build: {
    assetsDir: 'assets/react',
  },
});
