import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  optimizeDeps: { entries: ['index.html'], include: ['fflate'] },
  build: {
    assetsDir: 'assets/react',
    // A second entry keeps shared loader helpers out of the application entry.
    // Unrelated UI edits then leave the lazy editors' content hashes intact.
    rolldownOptions: {
      input: { index: 'index.html', 'video-editor': 'src/creation/editor/video-editor.mjs' },
    },
  },
});
