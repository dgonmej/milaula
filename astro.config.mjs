import { defineConfig } from 'astro/config';
import { cpSync } from 'node:fs';
import { Readable } from 'node:stream';

// milaula.dgonmej.com: static website; the data comes from milaula-api under /api/ (same address in production,
// thanks to nginx). In development and in the e2e preview, /api/ goes to the local API (:3050, or API_URL).
const API_URL = process.env.API_URL ?? 'http://localhost:3050';

/** Passes /api/... to the API, keeping method, headers, body and cookies (Vite's own proxy does not reach Astro's server) */
async function proxyApi(req, res, next) {
  if (!req.url?.startsWith('/api/')) return next();
  try {
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const upstream = await fetch(new URL(req.url, API_URL), {
      method: req.method,
      headers: Object.fromEntries(Object.entries(req.headers).filter(([key]) => key !== 'host' && key !== 'connection')),
      body: hasBody ? Readable.toWeb(req) : undefined,
      duplex: hasBody ? 'half' : undefined,
      redirect: 'manual',
    });
    res.statusCode = upstream.status;
    upstream.headers.forEach((value, key) => {
      if (key !== 'set-cookie' && key !== 'content-encoding' && key !== 'content-length') res.setHeader(key, value);
    });
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader('set-cookie', cookies);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'La API local no responde. ¿Está en marcha milaula-api?' }));
  }
}

/**
 * First in line, before Astro's own handlers: its trailing-slash check answers 404 to /api/auth/me. Astro puts them at
 * the front in its post hook, so this waits until every post hook has run (setImmediate) and then goes in front.
 */
const first = (server) => () =>
  void setImmediate(() => server.middlewares.stack.unshift({ route: '', handle: proxyApi }));
const apiProxy = { name: 'milaula-api-proxy', enforce: 'pre', configureServer: first, configurePreviewServer: first };

/**
 * What the PDF viewer loads on demand (scanned images, letters that the file does not carry), copied to public/pdfjs
 * from the package (not versioned). Without the engine that runs scripts inside a PDF: it is never turned on.
 */
const pdfAssets = {
  name: 'milaula-pdf-assets',
  hooks: {
    'astro:config:setup': ({ command }) => {
      if (command !== 'dev' && command !== 'build') return;
      for (const folder of ['wasm', 'cmaps', 'standard_fonts']) {
        cpSync(`node_modules/pdfjs-dist/${folder}`, `public/pdfjs/${folder}`, {
          recursive: true,
          filter: (path) => !path.includes('quickjs-eval'),
        });
      }
    },
  },
};

export default defineConfig({
  site: 'https://milaula.dgonmej.com',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [pdfAssets],
  vite: { plugins: [apiProxy] },
});
