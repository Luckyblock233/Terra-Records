import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://Luckyblock233.github.io',
  base: '/Terra-Records',
  output: 'static',
  trailingSlash: 'always',
  vite: { build: { target: 'es2022' } },
});
