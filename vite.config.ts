import { defineConfig } from 'vite';

// GitHub Pages serves the site under /shellsmith/: the workflow sets BASE. Locally it is the root
export default defineConfig({ base: process.env.BASE ?? '/' });
