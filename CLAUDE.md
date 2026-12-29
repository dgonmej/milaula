# milaula

Web de Milaula (tableros tipo Padlet para primaria y NEAE con los archivos en OneDrive): Astro estático con dgonmej-ui y tema propio. Detalle en `README.md`. Tareas en el área **ML** de dgonmej-api.

- Va con `milaula-api` (:3050) en la carpeta de al lado.
- Local: `npm run dev` (:4350). Comprobar: `npm run check`, `npm run test:e2e` (WebKit, 4 anchos; levanta su propio servidor en :4450).
- Solo en español.
- Estética «corcho y papel», no la de Apple por defecto: corcho rosa pastel con acento frambuesa (ML-28), papeles con chincheta y cinta, pizarra en la portada, Schoolbell en títulos y Lexend en el texto (`src/styles/theme.css`, variables `--ml-*` sobre `--ui-*`). Legible para NEAE. Solo modo claro por ahora. Propuestas en el lienzo https://claude.ai/artifact/6XVMJYbdxhxhiUudeS2Xrj (artboard D).
- Repo público: sin IP, claves ni datos del servidor en archivos versionados.
- Despliegue en https://milaula.dgonmej.com: la web, sola al fusionar en `main` (`.github/workflows/deploy.yml`); nginx en `deploy/`. Pasos del servidor en `milaula-api/deploy/README.md`, con la skill `deploy` y confirmación de Diego.
