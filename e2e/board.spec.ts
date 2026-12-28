/*
 * Changing boards (ML-05): the API and OneDrive are answered here, with a small board in memory, so the tests see
 * what the page asks for and how it shows the result.
 */
import { expect, test, type Page } from '@playwright/test';

type Card = { id: string; name: string; size: number; mimeType?: string; webUrl?: string; thumbnail?: string; link?: string };
type Section = { id: string | null; name: string | null; cards: Card[] };

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** A PDF with this many pages, each with a line of text */
function pdf(pages: number) {
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${pages}/Kids[${kids}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 40 Tf 60 400 Td (Hoja ${i + 1}) Tj ET`;
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 595]/Contents ${5 + i * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
      `<</Length ${text.length}>>stream\n${text}\nendstream`,
    );
  }
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj${object}endobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}

/** A board in memory behind /api/, and an OneDrive that takes uploads */
async function fakeApi(page: Page) {
  const state = {
    name: 'El bosque',
    calls: [] as string[],
    puts: [] as { range: string; bytes: number }[],
    /** Answers for the next pieces of an upload, before accepting them */
    failures: [] as number[],
    sections: [
      {
        id: 's1',
        name: 'Leemos',
        cards: [
          { id: 'f1', name: 'El erizo.pdf', size: 2400, mimeType: 'application/pdf', webUrl: 'https://onedrive.test/f1', thumbnail: 'https://thumbs.test/f1' },
          { id: 'f2', name: 'La ardilla.png', size: 900, mimeType: 'image/png', webUrl: 'https://onedrive.test/f2' },
          { id: 'f3', name: 'Sonidos.url', size: 60, link: 'https://www.ejemplo.es/sonidos', webUrl: 'https://onedrive.test/f3' },
        ],
      },
      { id: 's2', name: 'Jugamos', cards: [] },
    ] as Section[],
  };
  let next = 0;
  let uploading: { sectionId: string | null; name: string; size: number; received: number };
  const addCard = (sectionId: string | null, card: Omit<Card, 'id'>) => {
    const id = `n${++next}`;
    let section = state.sections.find((s) => s.id === sectionId);
    if (!section) state.sections.unshift((section = { id: null, name: null, cards: [] }));
    section.cards.push({ id, ...card });
    return id;
  };

  await page.route('https://thumbs.test/**', (route) => route.fulfill({ body: PIXEL, contentType: 'image/png' }));
  await page.route('https://upload.test/**', (route) => {
    const request = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    if (request.method() === 'DELETE') return route.fulfill({ status: 204, headers: cors });
    if (request.method() === 'GET') return route.fulfill({ headers: cors, json: { nextExpectedRanges: [`${uploading.received}-`] } });
    const failure = state.failures.shift();
    if (failure) return route.fulfill({ status: failure, headers: cors, json: {} });
    const range = request.headers()['content-range']!;
    const [, start, end] = /bytes (\d+)-(\d+)\//.exec(range)!.map(Number);
    state.puts.push({ range, bytes: end! - start! + 1 });
    uploading.received = end! + 1;
    if (uploading.received < uploading.size) return route.fulfill({ status: 202, headers: cors, json: {} });
    addCard(uploading.sectionId, { name: uploading.name, size: uploading.size, mimeType: 'application/pdf' });
    return route.fulfill({ status: 201, headers: cors, json: {} });
  });

  await page.route('**/api/**', (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace('/api', '');
    const body = request.postDataJSON?.() ?? {};
    if (method !== 'GET') state.calls.push(`${method} ${path} ${JSON.stringify(body)}`);
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/boards' && method === 'GET') return route.fulfill({ json: { boards: [] } });
    if (path === '/boards') {
      if (body.name === 'Repetido') return route.fulfill({ status: 409, json: { error: 'Ya hay un tablero con ese nombre.' } });
      state.name = body.name;
      state.sections = [];
      return route.fulfill({ status: 201, json: { id: 'b1', name: body.name } });
    }
    if (path === '/boards/b1' && method === 'GET') {
      return route.fulfill({ json: { id: 'b1', name: state.name, webUrl: 'https://onedrive.test/b1', sections: state.sections } });
    }
    if (path === '/boards/b1') state.name = body.name;
    if (path === '/boards/b1/sections') {
      state.sections.push({ id: 's9', name: body.name, cards: [] });
      return route.fulfill({ status: 201, json: { id: 's9' } });
    }
    if (path === '/boards/b1/links') {
      return route.fulfill({ status: 201, json: { id: addCard(body.sectionId, { name: `${body.name}.url`, size: 50, link: body.url }) } });
    }
    if (path === '/boards/b1/uploads') {
      uploading = { ...body, received: 0 };
      return route.fulfill({ status: 201, json: { uploadUrl: 'https://upload.test/1', chunkBytes: 320 * 1024 } });
    }
    const [, sectionId] = /\/sections\/([^/]+)$/.exec(path) ?? [];
    if (sectionId && method === 'DELETE') state.sections = state.sections.filter((s) => s.id !== sectionId);
    if (sectionId && method === 'PATCH') state.sections.find((s) => s.id === sectionId)!.name = body.name;
    const [, cardId, content] = /\/cards\/([^/]+)(\/content)?$/.exec(path) ?? [];
    if (content) {
      return cardId === 'f2'
        ? route.fulfill({ body: PIXEL, contentType: 'image/png' })
        : route.fulfill({ body: pdf(3), contentType: 'application/pdf' });
    }
    for (const section of state.sections) {
      if (cardId && method === 'DELETE') section.cards = section.cards.filter((card) => card.id !== cardId);
      const card = section.cards.find((c) => c.id === cardId);
      if (card && method === 'PATCH') card.name = `${body.name}.pdf`;
    }
    return method === 'DELETE' ? route.fulfill({ status: 204 }) : route.fulfill({ json: {} });
  });
  return state;
}

const openBoard = async (page: Page) => {
  await page.goto('/tablero/?id=b1');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Cargando…');
};
const column = (page: Page, name: string) => page.getByRole('region', { name });
const choose = async (page: Page, trigger: string, item: string) => {
  await page.getByRole('button', { name: trigger, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

test('a board is created from the list, and a repeated name is explained without losing it', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/tableros/');
  await page.getByRole('button', { name: 'Crear tablero' }).click();
  const dialog = page.locator('dgonmej-ui-dialog');
  await dialog.getByLabel('Nombre').fill('Repetido');
  await dialog.getByRole('button', { name: 'Crear tablero' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Ya hay un tablero con ese nombre.');
  await dialog.getByLabel('Nombre').fill('Los planetas');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tablero\/\?id=b1$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Los planetas');
  await expect(page.locator('#status')).toContainText('Este tablero está vacío');
});

test('without OneDrive, the list explains it and does not offer to create a board', async ({ page }) => {
  await fakeApi(page);
  await page.route('**/api/boards', (route) => route.fulfill({ status: 409, json: { error: 'OneDrive no está conectado.' } }));
  await page.goto('/tableros/');
  await expect(page.locator('#status')).toHaveText('OneDrive no está conectado.');
  await expect(page.getByRole('button', { name: 'Crear tablero' })).toBeHidden();
});

test('a section is created, renamed and deleted; with files it cannot be deleted', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Añadir', 'Nueva sección');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Cantamos');
  await page.keyboard.press('Enter');
  await expect(column(page, 'Cantamos')).toBeVisible();
  // The focus goes to the new one, not to the start of the page
  await expect(page.locator('[data-id="s9"] .options')).toBeFocused();

  await choose(page, 'Opciones de la sección «Cantamos»', 'Cambiar nombre');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Cantamos y bailamos');
  await page.getByRole('button', { name: 'Guardar nombre' }).click();
  await choose(page, 'Opciones de la sección «Cantamos y bailamos»', 'Borrar sección');
  await page.locator('dgonmej-ui-dialog').getByRole('button', { name: 'Borrar sección' }).click();
  await expect(column(page, 'Cantamos y bailamos')).toHaveCount(0);

  await page.getByRole('button', { name: 'Opciones de la sección «Leemos»' }).click();
  await expect(page.getByRole('menuitem', { name: 'Borrar sección' })).toBeDisabled();
  expect(state.calls.filter((call) => call.startsWith('DELETE'))).toEqual(['DELETE /boards/b1/sections/s9 {}']);
});

test('files are uploaded in pieces to their section, and go on after a failure', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  state.failures = [503];
  const chooser = page.waitForEvent('filechooser');
  await choose(page, 'Añadir a «Jugamos»', 'Subir archivos');
  await (await chooser).setFiles([
    { name: 'Bellotas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(700 * 1024) },
    { name: 'Setas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1000) },
  ]);
  await expect(column(page, 'Jugamos').getByRole('article')).toHaveCount(2);
  expect(state.puts.map((put) => put.range)).toEqual([
    'bytes 0-327679/716800',
    'bytes 327680-655359/716800',
    'bytes 655360-716799/716800',
    'bytes 0-999/1000',
  ]);
  await expect(page.locator('#uploads')).toBeHidden();
});

test('a file that cannot be uploaded says why and does not stop the rest', async ({ page }) => {
  await fakeApi(page);
  await openBoard(page);
  await page.route('**/api/boards/b1/uploads', (route) =>
    route.request().postDataJSON().name === 'Enorme.mp4'
      ? route.fulfill({ status: 413, json: { error: 'El archivo es demasiado grande (250 MB como mucho).' } })
      : route.fallback(),
  );
  const chooser = page.waitForEvent('filechooser');
  await choose(page, 'Añadir a «Jugamos»', 'Subir archivos');
  await (await chooser).setFiles([
    { name: 'Enorme.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(10) },
    { name: 'Setas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10) },
  ]);
  const uploads = page.getByRole('region', { name: 'Subidas' });
  await expect(uploads.getByRole('alert')).toHaveText('El archivo es demasiado grande (250 MB como mucho).');
  await expect(column(page, 'Jugamos').getByRole('button', { name: 'Setas', exact: true })).toBeVisible();
  await uploads.getByRole('button', { name: 'Quitar' }).click();
  await expect(uploads).toBeHidden();
});

test('while files are uploading, menus stay open and a waiting file can be cancelled', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/boards/b1/uploads', async (route) => {
    await held;
    await route.fallback();
  });
  const chooser = page.waitForEvent('filechooser');
  await choose(page, 'Añadir a «Jugamos»', 'Subir archivos');
  await (await chooser).setFiles(['Uno.pdf', 'Dos.pdf'].map((name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(10) })));
  const uploads = page.getByRole('region', { name: 'Subidas' });
  await uploads.getByRole('button', { name: 'Cancelar' }).nth(1).click();
  await expect(uploads.getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Opciones de «El erizo»' }).click();
  release();
  await expect(uploads).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page.getByRole('menuitem', { name: 'Cambiar nombre' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(column(page, 'Jugamos').getByRole('button', { name: 'Uno', exact: true })).toBeVisible();
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  expect(state.puts).toHaveLength(1);
});

test('a link is pasted, even without https, and its card shows where it goes', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Pegar enlace');
  await page.getByLabel('Dirección').fill('ejemplo.es/juego');
  await page.getByLabel('Título de la tarjeta').fill('Juego');
  await page.getByRole('button', { name: 'Añadir enlace' }).click();
  await expect(page.getByRole('link', { name: 'Juego', exact: true })).toHaveAttribute('href', 'https://ejemplo.es/juego');
  await expect(column(page, 'Jugamos').getByText('Enlace a ejemplo.es')).toBeVisible();
  expect(state.calls).toEqual(['POST /boards/b1/links {"sectionId":"s2","name":"Juego","url":"https://ejemplo.es/juego"}']);
});

test('an address that is not a web page never becomes a link', async ({ page }) => {
  const state = await fakeApi(page);
  const card = state.sections[0]!.cards.find(({ id }) => id === 'f3')! as { link?: string; webUrl?: string };
  card.link = 'javascript:alert(1)';
  card.webUrl = undefined;
  await openBoard(page);
  await expect(column(page, 'Leemos').getByText('Sonidos', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sonidos', exact: true })).toHaveCount(0);
  await expect(page.locator('a[href^="javascript"]')).toHaveCount(0);
});

test('a card is renamed and deleted after confirming', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones de «El erizo»', 'Cambiar nombre');
  await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveValue('El erizo');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('El erizo dormilón');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'El erizo dormilón', exact: true })).toBeFocused();

  await choose(page, 'Opciones de «El erizo dormilón»', 'Borrar');
  await page.locator('dgonmej-ui-dialog').getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.calls.some((call) => call.startsWith('DELETE'))).toBe(false);
  await choose(page, 'Opciones de «El erizo dormilón»', 'Borrar');
  // Closed while it is being deleted: the card still has to go
  await page.route('**/cards/f1', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fallback();
  });
  await page.locator('dgonmej-ui-dialog').getByRole('button', { name: 'Borrar tarjeta' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'El erizo dormilón', exact: true })).toHaveCount(0);
});

test('a PDF is seen here with all its pages, and an image too', async ({ page }) => {
  await fakeApi(page);
  await openBoard(page);
  await page.getByRole('button', { name: 'El erizo', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'El erizo' });
  const first = viewer.getByRole('img', { name: 'Página 1 de 3' });
  await expect(first).toBeVisible();
  await expect(viewer.getByRole('img')).toHaveCount(3);
  // Something has been drawn on it: not everything is white
  await expect
    .poll(() =>
      first.evaluate((canvas: HTMLCanvasElement) =>
        canvas.width === 0 ? false : canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 < 3 && v < 100),
      ),
    )
    .toBe(true);
  // Away and back at once, several times: the first page is drawn in the end
  const content = page.locator('#viewer-content');
  for (let i = 0; i < 4; i++) await content.evaluate((el, down) => (el.scrollTop = down ? el.scrollHeight : 0), i % 2 === 0);
  await expect.poll(() => first.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(page.getByRole('button', { name: 'El erizo', exact: true })).toBeFocused();

  await page.getByRole('button', { name: 'La ardilla', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('img', { name: 'La ardilla' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Abrir en OneDrive' })).toHaveAttribute('href', 'https://onedrive.test/f2');
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const width of [320, 768, 1280])
  test(`menus, dialogs and viewer fit at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await fakeApi(page);
    await openBoard(page);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    };
    await fits();
    await page.getByRole('button', { name: 'Opciones de «El erizo»' }).click();
    const box = (await page.getByRole('menu', { name: 'Opciones de «El erizo»' }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'El erizo', exact: true }).click();
    await expect(page.getByRole('img', { name: 'Página 1 de 3' })).toBeVisible();
    await fits();
  });
