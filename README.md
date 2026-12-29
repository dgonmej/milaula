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
- `/tableros/` y `/tablero/?id=…`: los tableros, cargados en el navegador desde la API. Sin sesión, a `/entrar/`. Desde aquí se crean tableros y secciones, se suben archivos, se pegan enlaces y se ordenan, se mueven, se renombran o se borran las tarjetas (`src/scripts/board.ts`). Se arrastran por su asa (SortableJS) o, con teclado, desde su menú. También se escriben notas (texto sin formato), se hacen fotos con la cámara (se suben como un archivo más, con la fecha por nombre) y cada tarjeta puede tener un color. Lo que se cambia directamente en OneDrive aparece solo en el tablero abierto: cada 15 segundos, y al volver a la pestaña, pregunta a la API si hay una versión nueva, y espera si se está haciendo algo.
- `/ver/#…`: lo que enseña el enlace secreto de un tablero, sin cuenta y solo para verlo (`src/scripts/shared.ts`). Los archivos pasan por la API. No se indexa; el enlace va tras el `#` para que no quede en los registros de la web. En `deploy/nginx-milaula.conf`, `/api/shared/` va fuera de los registros de accesos y de errores: hay que copiarlo al servidor antes de publicar.

Las tarjetas y las secciones pueden llevar un pictograma de [ARASAAC](https://arasaac.org) (`src/lib/pictograms.ts`), que llega siempre por la API. Donde se ve alguno sale la cita que pide su licencia (CC BY-NC-SA, sin uso comercial). «Poner lectura fácil», en las opciones del tablero, cambia solo lo que ve el alumnado, el enlace secreto y la presentación: todo en una columna, más grande y sin los datos de los archivos.

«Grabar audio», en «Añadir», graba con el micrófono hasta 5 minutos (`src/lib/recorder.ts` y `src/lib/recording.ts`) y lo sube como un archivo más: M4A o, si el navegador no sabe grabarlo, WAV. El permiso del micrófono (`Permissions-Policy`) y el `blob:` para escucharlo antes de añadirlo están en `deploy/security-milaula.conf`.

El enlace se crea, se copia, se cambia y se anula desde las opciones del tablero («Compartir…»), con un QR dibujado en el navegador. «Presentar» (en el tablero y en el enlace) enseña las tarjetas una a una a pantalla completa: flechas, botones o deslizando el dedo.

Un tablero se ve en columnas, como muro o como línea de tiempo (opciones del tablero). La línea de tiempo numera las tarjetas en el orden de las columnas, con cada sección como etapa, y se reordena igual que ellas (`src/lib/timeline.ts`).

«Imprimir o guardar en PDF» (opciones del tablero) abre el diálogo de imprimir del navegador con una hoja A4 hecha aparte (`src/lib/print.ts`): secciones y tarjetas en el orden de las columnas, también en un muro, con las fotos y los pictogramas.

Los archivos van del navegador a OneDrive directamente, en trozos (`src/lib/upload.ts`). Los PDF, imágenes, vídeos y audios se ven en la propia página (`src/lib/viewer.ts`); los PDF, con pdf.js, que solo se descarga al abrir uno. Word, PowerPoint y Excel se ven con el visor de Microsoft, incrustado: la API da un pase de 10 minutos para ese archivo y no se carga nada de Microsoft hasta abrir la tarjeta. Los vídeos de YouTube y Vimeo y los archivos públicos de Google Drive también se ven dentro (`src/lib/embeds.ts`) y no se les pide nada hasta abrirlos; las demás webs son tarjetas con su imagen, que da la API, y se abren aparte. Las direcciones de OneDrive, del visor y de esos servicios están permitidas en `deploy/security-milaula.conf`: si cambia, hay que copiarlo al servidor antes de publicar la web.

## Comprobar

- `npm run check`: tipos de Astro.
- `npm run test:e2e`: compila y prueba la web en WebKit a 320, 375, 768 y 1280 px, con el sistema en claro y en oscuro (la primera vez: `npx playwright install webkit`).
- GitHub Actions pasa los dos en cada PR («Check»).

## Tareas

En el área **ML** de dgonmej-api (`dgonmej-api/scripts/tasks.sh list milaula`).
