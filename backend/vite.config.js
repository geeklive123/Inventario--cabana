import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    // El manifest de Vite lo consume @vite; el modo desarrollo recompila sin HMR.
    plugins: [react()],
    publicDir: false,
    base: '/build/',
    build: {
        outDir: 'public/build',
        emptyOutDir: false,
        manifest: 'manifest.json',
        rollupOptions: { input: 'resources/js/pos/main.tsx' },
    },
    test: {
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./resources/js/pos/test/setup.ts'],
        testTimeout: 15000,
    },
});
