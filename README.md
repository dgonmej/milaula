# milaula

Web de [Milaula](https://milaula.dgonmej.com): tableros de corcho para el aula, con recursos de primaria y NEAE ordenados en tarjetas y los archivos guardados en OneDrive. Va junto a la API [`milaula-api`](https://github.com/dgonmej/milaula-api), que se clona al lado.

Astro con los componentes de [dgonmej-ui](https://github.com/dgonmej/dgonmej-ui) (desde npm) y un tema propio de corcho y papel sobre sus tokens `--ui-*` (`src/styles/theme.css`): letra Schoolbell en los títulos y Lexend en el texto, chinchetas, cinta adhesiva y papeles de colores. Solo modo claro por ahora.

## En local

```bash
git config core.hooksPath .githooks
npm install
npm run dev                 # http://localhost:4350 (pasa /api/ a milaula-api en :3050, o a API_URL)
```

## Páginas

- `/`: portada con un tablero de ejemplo fijo.
- `/entrar/`: inicio de sesión (las cuentas las crea la administración con `user:create`).
- `/tableros/` y `/tablero/?id=…`: los tableros, cargados en el navegador desde la API. Sin sesión, a `/entrar/`.

## Comprobar

- `npm run check`: tipos de Astro.
- `npm run test:e2e`: compila y prueba la web en WebKit a 320, 375, 768 y 1280 px, con el sistema en claro y en oscuro (la primera vez: `npx playwright install webkit`).
- GitHub Actions pasa los dos en cada PR («Check»).

## Tareas

En el área **ML** de dgonmej-api (`dgonmej-api/scripts/tasks.sh list milaula`).
