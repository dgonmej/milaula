import { defineConfig } from 'astro/config';

// milaula.dgonmej.com. Static for now; the boards come from milaula-api (in development, :3050)
export default defineConfig({
  site: 'https://milaula.dgonmej.com',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
});
