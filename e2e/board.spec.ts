/*
 * Changing boards (ML-05): the API and OneDrive are answered here, with a small board in memory, so the tests see
 * what the page asks for and how it shows the result.
 */
import { expect, test, type Page } from '@playwright/test';

type Card = { id: string; name: string; size: number; mimeType?: string; webUrl?: string; thumbnail?: string; link?: string; text?: string; color?: string; pictogram?: number; x?: number; y?: number };
/** A note as the API gives it: its first line stands for a name */
const noteCard = (text: string, color: string | null) => ({ name: text.split('\n')[0]!, size: 0, text, color: color ?? undefined });
type Section = { id: string | null; name: string | null; pictogram?: number; cards: Card[] };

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
    /** Messages with which the next moves are refused */
    refusals: [] as string[],
    layout: 'columns',
    easyRead: false,
    /** Changes when something does in OneDrive itself */
    version: 'v1',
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
    if (path === '/boards/b1/version') return route.fulfill({ json: { version: state.version } });
    if (path === '/boards/b1' && method === 'GET') {
      return route.fulfill({
        json: { id: 'b1', name: state.name, webUrl: 'https://onedrive.test/b1', version: state.version, layout: state.layout, easyRead: state.easyRead, sections: state.sections },
      });
    }
    if (path === '/boards/b1' && body.layout) {
      state.layout = body.layout;
      return route.fulfill({ json: {} });
    }
    if (path === '/boards/b1' && body.easyRead !== undefined) {
      state.easyRead = body.easyRead;
      return route.fulfill({ json: {} });
    }
    if (path === '/boards/b1') state.name = body.name;
    if (path === '/pictograms') {
      const q = new URL(request.url()).searchParams.get('q')!;
      if (q === 'falla') return route.fulfill({ status: 502, json: { error: 'El buscador de pictogramas no responde.' } });
      return route.fulfill({ json: { pictograms: q === 'nada' ? [] : [{ id: 11, name: 'erizo' }, { id: 12, name: 'animal' }] } });
    }
    if (path.startsWith('/pictograms/')) return route.fulfill({ body: PIXEL, contentType: 'image/png' });
    if (path === '/boards/b1/wall') {
      for (const { id, x, y } of body.cards) Object.assign(state.sections.flatMap((s) => s.cards).find((card) => card.id === id)!, { x, y });
      return route.fulfill({ status: 204 });
    }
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
    if (path === '/boards/b1/notes') {
      return route.fulfill({ status: 201, json: { id: addCard(body.sectionId, noteCard(body.text, body.color)) } });
    }
    const [, given] = /\/(?:cards|sections)\/([^/]+)$/.exec(path) ?? [];
    if (method === 'PATCH' && given && body.pictogram !== undefined) {
      const all = state.sections.flatMap((s) => [s, ...s.cards]);
      all.find(({ id }) => id === given)!.pictogram = body.pictogram ?? undefined;
      return route.fulfill({ json: { id: given } });
    }
    const [, changed] = /\/cards\/([^/]+)$/.exec(path) ?? [];
    if (method === 'PATCH' && changed && body.name === undefined) {
      const card = state.sections.flatMap((s) => s.cards).find(({ id }) => id === changed)!;
      if (body.text !== undefined) Object.assign(card, noteCard(body.text, body.color));
      card.color = body.color ?? undefined;
      return route.fulfill({ json: { id: changed } });
    }
    const [, moved] = /\/cards\/([^/]+)\/move$/.exec(path) ?? [];
    if (moved) {
      const refusal = state.refusals.shift();
      if (refusal) return route.fulfill({ status: 409, json: { error: refusal } });
      const from = state.sections.find((s) => s.cards.some((card) => card.id === moved))!;
      const [card] = from.cards.splice(from.cards.findIndex(({ id }) => id === moved), 1);
      let to = state.sections.find((s) => s.id === body.sectionId);
      if (!to) state.sections.unshift((to = { id: null, name: null, cards: [] }));
      const at = to.cards.findIndex(({ id }) => id === body.before);
      to.cards.splice(at === -1 ? to.cards.length : at, 0, card!);
      state.sections = state.sections.filter((s) => s.id || s.cards.length);
      return route.fulfill({ json: { cards: to.cards.map(({ id }) => id) } });
    }
    const [, sectionId] = /\/sections\/([^/]+)$/.exec(path) ?? [];
    if (sectionId && method === 'DELETE') state.sections = state.sections.filter((s) => s.id !== sectionId);
    if (sectionId && body.index !== undefined) {
      const [section] = state.sections.splice(state.sections.findIndex((s) => s.id === sectionId), 1);
      state.sections.splice(body.index, 0, section!);
      return route.fulfill({ json: { sections: state.sections.map(({ id }) => id) } });
    }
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

test('presenting and sharing are in sight on wide screens, and the menus go in groups', async ({ page }) => {
  await fakeApi(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBoard(page);
  await page.getByRole('button', { name: 'Compartir', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Opciones del tablero', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Opciones del tablero' }).getByRole('separator')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Opciones de «El erizo»' }).click();
  // Deleting goes last
  await expect(page.getByRole('menu', { name: 'Opciones de «El erizo»' }).getByRole('menuitem').last()).toHaveText('Borrar');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(page.getByRole('button', { name: 'Presentar', exact: true })).toBeHidden();
  await expect(page.locator('footer .paper')).toHaveCount(1);
});

test('with little height, every option of a menu can be reached', async ({ page }) => {
  await fakeApi(page);
  await page.setViewportSize({ width: 660, height: 330 });
  await openBoard(page);
  await page.getByRole('button', { name: 'Opciones de «El erizo»' }).click();
  const menu = page.getByRole('menu', { name: 'Opciones de «El erizo»' });
  for (const item of [menu.getByRole('menuitem').first(), menu.getByRole('menuitem').last()]) {
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Borrar' })).toBeInViewport({ ratio: 1 });
});

test('a board is duplicated while it stays usable, and the copy is offered when ready', async ({ page }) => {
  await fakeApi(page);
  let asked = 0;
  await page.route('**/api/boards/b1/copies', (route) => route.fulfill({ status: 202, json: { id: 'c1' } }));
  await page.route('**/api/boards/copies/c1', (route) =>
    route.fulfill({ json: ++asked < 2 ? { status: 'copying' } : { status: 'done', boardId: 'b2' } }),
  );
  await openBoard(page);
  await choose(page, 'Opciones del tablero', 'Duplicar tablero');
  await page.getByRole('button', { name: 'Duplicar', exact: true }).click();
  const notice = page.locator('#copy-notice');
  await expect(notice).toContainText('Duplicando el tablero');
  await expect(notice).toContainText('La copia ya está lista', { timeout: 10_000 });
  await expect(notice.getByRole('link', { name: 'Abrir la copia' })).toHaveAttribute('href', '/tablero/?id=b2');
  expect(await overflow(page)).toBe(0);
});

test('a copy that fails says so', async ({ page }) => {
  await fakeApi(page);
  await page.route('**/api/boards/b1/copies', (route) => route.fulfill({ status: 202, json: { id: 'c1' } }));
  await page.route('**/api/boards/copies/c1', (route) =>
    route.fulfill({ json: { status: 'failed', error: 'No se ha podido duplicar el tablero.' } }),
  );
  await openBoard(page);
  await choose(page, 'Opciones del tablero', 'Duplicar tablero');
  await page.getByRole('button', { name: 'Duplicar', exact: true }).click();
  await expect(page.locator('#copy-notice')).toContainText('No se ha podido duplicar el tablero.', { timeout: 10_000 });
  await expect(page.locator('#copy-notice').getByRole('button', { name: 'Reintentar' })).toBeVisible();
});

test('a board is created from the list, and a repeated name is explained without losing it',async ({ page }) => {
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

test('a link can be pasted without a title: the API gives it that of the page', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Pegar enlace');
  await page.getByRole('button', { name: 'Añadir enlace' }).click();
  await expect(page.getByText('Rellena este dato.')).toHaveCount(1);
  await page.getByLabel('Dirección').fill('https://ejemplo.es/juego');
  await page.getByRole('button', { name: 'Añadir enlace' }).click();
  await expect.poll(() => state.calls).toEqual(['POST /boards/b1/links {"sectionId":"s2","url":"https://ejemplo.es/juego"}']);
});

test('a page of YouTube that is not a video is told before adding it, and can be added all the same', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Pegar enlace');
  const notice = page.getByText('Esta página de YouTube no es un vídeo');
  const address = page.getByLabel('Dirección');
  for (const other of ['youtu', 'youtube.com/watch?v=abcdefghi_1', 'https://youtu.be/abcdefghi_1', 'https://ejemplo.es/youtube.com']) {
    await address.fill(other);
    await expect(notice).toHaveCount(0);
  }
  await address.fill('https://www.youtube.com/results?search_query=bosque');
  await expect(notice).toBeVisible();
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/yt-${width}.png` });
  }
  await page.getByRole('button', { name: 'Añadir enlace' }).click();
  await expect.poll(() => state.calls).toEqual(['POST /boards/b1/links {"sectionId":"s2","url":"https://www.youtube.com/results?search_query=bosque"}']);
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

const titles = (page: Page, name: string) => column(page, name).getByRole('heading', { level: 3 });
const said = (page: Page) => page.locator('#announcer');

test('a card is moved from its menu: up, down and to another section, saying where it is', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'El erizo', 'Sonidos']);
  await expect(said(page)).toHaveText('«El erizo», 2 de 3 en «Leemos»');
  // Ready to go on with the keyboard
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Bajar' }).press('Enter');
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'Sonidos', 'El erizo']);
  await expect(said(page)).toHaveText('«El erizo», 3 de 3 en «Leemos»');
  await page.getByRole('button', { name: 'Opciones de «El erizo»' }).click();
  await expect(page.getByRole('menuitem', { name: 'Bajar' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await choose(page, 'Opciones de «El erizo»', 'Subir');
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'El erizo', 'Sonidos']);

  await choose(page, 'Opciones de «El erizo»', 'Mover a…');
  await page.getByLabel('Sección', { exact: true }).selectOption('Jugamos');
  await page.getByRole('button', { name: 'Mover tarjeta' }).click();
  await expect(titles(page, 'Jugamos')).toHaveText(['El erizo']);
  await expect(said(page)).toHaveText('«El erizo», 1 de 1 en «Jugamos»');
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();

  // Out of every section, to a column that did not exist
  await choose(page, 'Opciones de «El erizo»', 'Mover a…');
  await page.getByLabel('Sección', { exact: true }).selectOption('Para empezar');
  await page.getByRole('button', { name: 'Mover tarjeta' }).click();
  await expect(titles(page, 'Para empezar')).toHaveText(['El erizo']);
  await expect(said(page)).toHaveText('«El erizo», 1 de 1 en «Para empezar»');

  await page.reload();
  await expect(titles(page, 'Para empezar')).toHaveText(['El erizo']);
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'Sonidos']);
  expect(state.calls).toEqual([
    'POST /boards/b1/cards/f1/move {"sectionId":"s1","before":"f3"}',
    'POST /boards/b1/cards/f1/move {"sectionId":"s1","before":null}',
    'POST /boards/b1/cards/f1/move {"sectionId":"s1","before":"f3"}',
    'POST /boards/b1/cards/f1/move {"sectionId":"s2","before":null}',
    'POST /boards/b1/cards/f1/move {"sectionId":null,"before":null}',
  ]);
});

/** Takes a card by its handle and leaves it at a point, slowly as a hand does */
async function drag(page: Page, cardId: string, to: { x: number; y: number }) {
  const handle = page.locator(`[data-id="${cardId}"] .handle`);
  await handle.scrollIntoViewIfNeeded();
  // A menu that is closing may still be over it
  await handle.click({ trial: true });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 15 });
  await page.waitForTimeout(250);
  await page.mouse.move(to.x + 1, to.y + 1);
  await page.waitForTimeout(100);
  // The card goes with the pointer
  const dragged = (await page.locator('.is-dragged .handle').boundingBox())!;
  expect(Math.abs(dragged.x + dragged.width / 2 - to.x)).toBeLessThan(12);
  expect(Math.abs(dragged.y + dragged.height / 2 - to.y)).toBeLessThan(12);
  await page.mouse.up();
}

test('a card is dragged by its handle, in its column and to an empty one', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const state = await fakeApi(page);
  await openBoard(page);
  const first = (await page.locator('[data-id="f1"]').boundingBox())!;
  await drag(page, 'f3', { x: first.x + first.width - 40, y: first.y + 15 });
  await expect(titles(page, 'Leemos')).toHaveText(['Sonidos', 'El erizo', 'La ardilla']);
  await expect(said(page)).toHaveText('«Sonidos», 1 de 3 en «Leemos»');

  const add = (await page.getByRole('button', { name: 'Añadir a «Jugamos»' }).boundingBox())!;
  await drag(page, 'f2', { x: add.x + add.width / 2, y: add.y + 10 });
  await expect(titles(page, 'Jugamos')).toHaveText(['La ardilla']);
  await expect(titles(page, 'Leemos')).toHaveText(['Sonidos', 'El erizo']);
  await expect(said(page)).toHaveText('«La ardilla», 1 de 1 en «Jugamos»');
  // It has not opened what was being dragged
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.calls).toEqual([
    'POST /boards/b1/cards/f3/move {"sectionId":"s1","before":"f1"}',
    'POST /boards/b1/cards/f2/move {"sectionId":"s2","before":null}',
  ]);
});

test('a move that is refused is explained and undone', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  state.refusals.push('Esa tarjeta ya no está.');
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect(page.getByText('Esa tarjeta ya no está.')).toBeVisible();
  await expect(titles(page, 'Leemos')).toHaveText(['El erizo', 'La ardilla', 'Sonidos']);
  await expect(said(page)).toHaveText('');
});

test('sections are moved from their menu', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones de la sección «Jugamos»', 'Mover antes');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Jugamos', 'Leemos']);
  await expect(said(page)).toHaveText('Sección «Jugamos», 1 de 2');
  await expect(page.locator('[data-id="s2"] .options')).toBeFocused();
  await page.getByRole('button', { name: 'Opciones de la sección «Jugamos»' }).click();
  await expect(page.getByRole('menuitem', { name: 'Mover antes' })).toBeDisabled();
  expect(state.calls).toEqual(['PATCH /boards/b1/sections/s2 {"index":0}']);
});

test('two moves in a row reach the API in order, and an older reading does not undo them', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await page.route('**/cards/*/move', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fallback();
  });
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await choose(page, 'Opciones de «Sonidos»', 'Subir');
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'Sonidos', 'El erizo']);
  expect(state.calls.length).toBeLessThan(2);
  // While they are on their way, a section is created and the board is read again
  await choose(page, 'Añadir', 'Nueva sección');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Escribimos');
  await page.keyboard.press('Enter');
  await expect(column(page, 'Escribimos')).toBeVisible();
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'Sonidos', 'El erizo']);
  expect(state.calls.filter((call) => call.includes('/move'))).toEqual([
    'POST /boards/b1/cards/f1/move {"sectionId":"s1","before":"f3"}',
    'POST /boards/b1/cards/f3/move {"sectionId":"s1","before":"f1"}',
  ]);
});

test('after a move, the page does not jump back when the board is read again', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await fakeApi(page);
  await openBoard(page);
  await page.route('**/cards/*/move', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fallback();
  });
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  const bottom = await page.evaluate(() => {
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    return scrollY;
  });
  await expect(said(page)).not.toHaveText('');
  await page.waitForTimeout(500);
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - bottom)).toBeLessThan(5);
});

test('a note is written with its colour, edited, moved and deleted', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  const dialog = page.locator('dgonmej-ui-dialog');

  await choose(page, 'Añadir a «Jugamos»', 'Escribir nota');
  await dialog.getByLabel('Texto').fill('Traed una hoja');
  await page.keyboard.press('Enter');
  await page.keyboard.type('seca');
  await dialog.getByLabel('Color').selectOption('yellow');
  await dialog.getByRole('button', { name: 'Añadir nota' }).click();
  const note = column(page, 'Jugamos').locator('.card');
  await expect(note.locator('p')).toHaveText('Traed una hoja\nseca', { useInnerText: true });
  await expect(note).toHaveAttribute('data-color', 'yellow');
  expect(state.calls.at(-1)).toBe('POST /boards/b1/notes {"sectionId":"s2","text":"Traed una hoja\\nseca","color":"yellow"}');

  await choose(page, 'Opciones de «Traed una hoja»', 'Editar nota');
  await expect(dialog.getByLabel('Color')).toHaveValue('yellow');
  await dialog.getByLabel('Texto').fill('Traed dos hojas');
  await dialog.getByLabel('Color').selectOption('none');
  await dialog.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(note.locator('p')).toHaveText('Traed dos hojas');
  await expect(note).not.toHaveAttribute('data-color');

  await choose(page, 'Opciones de «Traed dos hojas»', 'Mover a…');
  await dialog.getByLabel('Sección').selectOption('s1');
  await dialog.getByRole('button', { name: 'Mover tarjeta' }).click();
  await expect(column(page, 'Leemos').locator('.card')).toHaveCount(4);

  await choose(page, 'Opciones de «Traed dos hojas»', 'Borrar');
  await expect(dialog).toContainText('no se puede recuperar');
  await dialog.getByRole('button', { name: 'Borrar tarjeta' }).click();
  await expect(column(page, 'Leemos').locator('.card')).toHaveCount(3);
});

test('a file gets a colour from its menu', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones de «El erizo»', 'Color…');
  const dialog = page.locator('dgonmej-ui-dialog');
  await dialog.getByLabel('Color', { exact: true }).selectOption('green');
  await dialog.getByRole('button', { name: 'Guardar color' }).click();
  await expect(page.locator('[data-id="f1"]')).toHaveAttribute('data-color', 'green');
  expect(state.calls.at(-1)).toBe('PATCH /boards/b1/cards/f1 {"color":"green"}');
});

test('a photo from the camera is uploaded like a file, with its date as name', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  const chooser = page.waitForEvent('filechooser');
  await choose(page, 'Añadir a «Jugamos»', 'Hacer foto');
  await expect(page.locator('#camera')).toHaveAttribute('capture', 'environment');
  await (await chooser).setFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: PIXEL });
  await expect(column(page, 'Jugamos').locator('.card')).toHaveCount(1);
  expect(state.calls.find((call) => call.includes('/uploads'))).toMatch(/"name":"Foto \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.jpg"/);
});

/** A microphone and a recorder that give a second of silence, as there is none here. m4a: whether it can write it */
async function fakeRecorder(page: Page, { m4a = true, denied = false } = {}) {
  await page.addInitScript(({ m4a, denied }) => {
    const open = ((window as any).openTracks = new Set());
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        async getUserMedia() {
          if (denied) throw new DOMException('no', 'NotAllowedError');
          const track = { stop: () => open.delete(track) };
          open.add(track);
          return { getTracks: () => [track] };
        },
      },
    });
    const silence = () => {
      const view = new DataView(new ArrayBuffer(44 + 88_200));
      const text = (at: number, letters: string) => [...letters].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF');
      view.setUint32(4, 36 + 88_200, true);
      text(8, 'WAVEfmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, 44_100, true);
      view.setUint32(28, 88_200, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      text(36, 'data');
      view.setUint32(40, 88_200, true);
      return new Blob([view]);
    };
    (window as any).MediaRecorder = class {
      static isTypeSupported = () => m4a;
      state = 'inactive';
      mimeType = 'audio/ogg';
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        setTimeout(() => {
          this.ondataavailable?.({ data: silence() });
          this.onstop?.();
        });
      }
    };
  }, { m4a, denied });
}
const openTracks = (page: Page) => page.evaluate(() => (window as any).openTracks.size);

test('an audio is recorded, needs a title and is uploaded to its section; if that fails, it is kept to try again', async ({ page }) => {
  const state = await fakeApi(page);
  await fakeRecorder(page);
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Grabar audio');
  const dialog = page.getByRole('dialog', { name: 'Grabar audio' });
  await dialog.getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(dialog.getByRole('timer')).toHaveText('0:00 de 5:00');
  await expect(dialog.getByRole('button', { name: 'Parar' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Parar' }).click();
  await expect(dialog.getByLabel('Lo que has grabado')).toBeVisible();
  expect(await openTracks(page)).toBe(0);

  await dialog.getByRole('button', { name: 'Añadir audio' }).click();
  await expect(dialog.getByText('Escribe un título.')).toBeVisible();
  // Escape does not lose what has been recorded
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  state.failures.push(507);
  await dialog.getByRole('textbox', { name: 'Título del audio' }).fill('Cómo se hace');
  await dialog.getByRole('button', { name: 'Añadir audio' }).click();
  await expect(dialog.getByText('No queda sitio en OneDrive.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Añadir audio' }).click();
  await expect(dialog).toBeHidden();
  await expect(column(page, 'Jugamos').locator('.card')).toHaveCount(1);
  const uploads = state.calls.filter((call) => call.includes('/uploads'));
  expect(uploads).toHaveLength(2);
  expect(uploads[1]).toBe('POST /boards/b1/uploads {"sectionId":"s2","name":"Cómo se hace.m4a","size":88244}');
});

test('cancelling the upload of an audio keeps the recording', async ({ page }) => {
  await fakeApi(page);
  await fakeRecorder(page);
  // OneDrive does not answer
  await page.route('https://upload.test/**', (route) => (route.request().method() === 'PUT' ? undefined : route.fallback()));
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Grabar audio');
  const dialog = page.getByRole('dialog', { name: 'Grabar audio' });
  await dialog.getByRole('button', { name: 'Empezar a grabar' }).click();
  await dialog.getByRole('button', { name: 'Parar' }).click();
  await dialog.getByRole('textbox', { name: 'Título del audio' }).fill('Hola');
  const sending = page.waitForRequest((request) => request.method() === 'PUT');
  await dialog.getByRole('button', { name: 'Añadir audio' }).click();
  await sending;
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Subida cancelada. El audio sigue aquí.');
  await expect(dialog.getByLabel('Lo que has grabado')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Añadir audio' })).toBeEnabled();
});

test('where M4A cannot be recorded, the audio is a WAV', async ({ page }) => {
  const state = await fakeApi(page);
  await fakeRecorder(page, { m4a: false });
  await openBoard(page);
  await choose(page, 'Añadir', 'Grabar audio');
  const dialog = page.getByRole('dialog', { name: 'Grabar audio' });
  await dialog.getByRole('button', { name: 'Empezar a grabar' }).click();
  await dialog.getByRole('button', { name: 'Parar' }).click();
  await dialog.getByRole('textbox', { name: 'Título del audio' }).fill('Hola');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  const [, size] = /"sectionId":null,"name":"Hola\.wav","size":(\d+)/.exec(state.calls.find((call) => call.includes('/uploads'))!)!;
  // A second at 22050 Hz, 16 bits and one channel
  expect(Math.abs(Number(size) - 44_144)).toBeLessThan(400);
});

test('without permission for the microphone it says so, and discarding a recording uploads nothing', async ({ page }) => {
  const state = await fakeApi(page);
  await fakeRecorder(page, { denied: true });
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Grabar audio');
  const dialog = page.getByRole('dialog', { name: 'Grabar audio' });
  await dialog.getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(dialog.getByRole('status')).toContainText('No hay permiso para usar el micrófono.');
  await dialog.getByRole('button', { name: 'Cerrar' }).click();

  await fakeRecorder(page);
  await openBoard(page);
  await choose(page, 'Añadir a «Jugamos»', 'Grabar audio');
  await dialog.getByRole('button', { name: 'Empezar a grabar' }).click();
  await dialog.getByRole('button', { name: 'Parar' }).waitFor();
  expect(await openTracks(page)).toBe(1);
  await dialog.getByRole('button', { name: 'Descartar' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => openTracks(page)).toBe(0);
  expect(state.calls).toEqual([]);
});

const cardsIn = (state: Awaited<ReturnType<typeof fakeApi>>) => state.sections.flatMap((section) => section.cards);
const placeOf = (state: Awaited<ReturnType<typeof fakeApi>>, id: string) => {
  const card = cardsIn(state).find((other) => other.id === id)!;
  return [card.x, card.y];
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('a board becomes a wall, a card is dragged and keeps its place, and the columns come back as they were', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones del tablero', 'Ver como muro');
  await expect(page.locator('#columns > .card')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Leemos' })).toHaveCount(0);

  const wall = (await page.locator('#columns').boundingBox())!;
  await drag(page, 'f1', { x: wall.x + wall.width / 2, y: wall.y + 450 });
  await expect(said(page)).toHaveText('«El erizo», colocada en el muro');
  const [x, y] = placeOf(state, 'f1');
  expect(x).toBeGreaterThan(0);
  // The handle is below the preview: the top of the card is higher than the pointer
  expect(y).toBeGreaterThan(200);
  // The others are saved where they were seen, so that they stay there
  expect(cardsIn(state).every((card) => card.x !== undefined && card.y !== undefined)).toBe(true);

  const before = (await page.locator('[data-id="f1"]').boundingBox())!;
  await page.reload();
  await expect(page.locator('#columns > .card')).toHaveCount(3);
  await expect.poll(async () => Math.abs((await page.locator('[data-id="f1"]').boundingBox())!.y - before.y)).toBeLessThan(6);

  await choose(page, 'Opciones de «El erizo»', 'Mover a la derecha');
  await expect(said(page)).toHaveText('«El erizo», movida a la derecha');
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  expect(placeOf(state, 'f1')).toEqual([Math.min(1000, x! + 125), y]);

  await choose(page, 'Opciones del tablero', 'Ver en columnas');
  await expect(titles(page, 'Leemos')).toHaveText(['El erizo', 'La ardilla', 'Sonidos']);
  expect(state.calls.some((call) => call.includes('/move'))).toBe(false);
});

test('on a phone the wall is an ordered list, moved from the menu', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const state = await fakeApi(page);
  state.layout = 'wall';
  await openBoard(page);
  const names = page.locator('#columns > .card h3');
  await expect(names).toHaveText(['El erizo', 'La ardilla', 'Sonidos']);
  await expect(page.locator('.handle').first()).toBeHidden();
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect(names).toHaveText(['La ardilla', 'El erizo', 'Sonidos']);
  await expect(said(page)).toHaveText('«El erizo», 2 de 3');
  await expect(page.locator('[data-id="f1"] .options')).toBeFocused();
  await page.reload();
  await expect(names).toHaveText(['La ardilla', 'El erizo', 'Sonidos']);
  expect(await overflow(page)).toBe(0);
});

test('a wall put in order on a phone has no card over another on a computer', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const state = await fakeApi(page);
  state.layout = 'wall';
  const long = 'Mañana traed una hoja seca, unas tijeras y una caja de zapatos. '.repeat(12);
  state.sections[0]!.cards.push(
    { id: 'l1', ...noteCard(long, 'yellow') },
    { id: 'l2', ...noteCard('Corta', null) },
    { id: 'l3', ...noteCard(`${long}\n\n${long}`, null) },
    { id: 'l4', name: 'Una ficha con un nombre bastante largo para la tarjeta del muro.pdf', size: 900, mimeType: 'application/pdf', thumbnail: 'https://thumbs.test/l4' },
    { id: 'l5', ...noteCard('Otra', null) },
  );
  await openBoard(page);
  const ids = () => page.locator('#columns > .card').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.id));
  await expect.poll(ids).toEqual(['f1', 'f2', 'f3', 'l1', 'l2', 'l3', 'l4', 'l5']);
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect.poll(ids).toEqual(['f2', 'f1', 'f3', 'l1', 'l2', 'l3', 'l4', 'l5']);
  // Now that all have a place: a tall one goes where a short one was
  await page.locator('[data-id="l3"] .options').click();
  await page.getByRole('menuitem', { name: 'Subir' }).click();
  await expect.poll(ids).toEqual(['f2', 'f1', 'f3', 'l1', 'l3', 'l2', 'l4', 'l5']);

  const covered = () =>
    page.locator('#columns > .card').evaluateAll((cards) => {
      const boxes = cards.map((card) => {
        const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = card as HTMLElement;
        return { id: (card as HTMLElement).dataset.id, x, y, w, h };
      });
      return boxes.flatMap((a, i) =>
        boxes.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${a.id} ${b.id}`),
      );
    });
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await expect(page.locator('#columns > .card')).toHaveCount(8);
    await page.evaluate(() => Promise.all([...document.querySelectorAll<HTMLElement & { updateComplete?: Promise<unknown> }>('#columns dgonmej-ui-button')].map((part) => part.updateComplete)));
    expect(await covered()).toEqual([]);
  }
});

test('nothing sticks out of the wall from 320 to 1280 px', async ({ page }) => {
  const state = await fakeApi(page);
  state.layout = 'wall';
  Object.assign(cardsIn(state)[0]!, { x: 1000, y: 0 });
  await openBoard(page);
  for (const width of [320, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(() => overflow(page)).toBe(0);
    // Between the list and the wall the board is drawn again: polled until it is done
    await expect
      .poll(() =>
        page.locator('#columns > .card').evaluateAll((cards, limit) => {
          const boxes = cards.map((card) => card.getBoundingClientRect());
          return boxes.length === 3 && boxes.every((box) => box.left >= -4 && box.right <= limit + 4);
        }, width),
      )
      .toBe(true);
  }
});

test('leaving with moves on their way asks first', async ({ page }) => {
  await fakeApi(page);
  await openBoard(page);
  const wouldAsk = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/cards/*/move', async (route) => {
    await held;
    await route.fallback();
  });
  expect(await wouldAsk()).toBe(false);
  await choose(page, 'Opciones de «El erizo»', 'Bajar');
  await expect(titles(page, 'Leemos')).toHaveText(['La ardilla', 'El erizo', 'Sonidos']);
  expect(await wouldAsk()).toBe(true);
  release();
  await expect.poll(wouldAsk).toBe(false);
});

test('menus and dialogs stay on paper with the system in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 800 });
  await fakeApi(page);
  await page.goto('/tablero/?id=b1');
  const PAPER = 'rgb(255, 253, 246)';
  const INK = 'rgb(43, 33, 24)';
  const look = (selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const { backgroundColor, color } = getComputedStyle(el);
      return { backgroundColor, color };
    });

  await page.locator('[data-id="f1"] .options').click();
  await expect(page.getByRole('menuitem', { name: 'Cambiar nombre' })).toBeVisible();
  expect(await look('[data-id="f1"] .menu')).toEqual({ backgroundColor: PAPER, color: INK });

  await page.getByRole('menuitem', { name: 'Cambiar nombre' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await look('dgonmej-ui-dialog dialog')).toEqual({ backgroundColor: PAPER, color: INK });
});

/** As when coming back to the tab: the page asks at once whether there is something new */
const comeBack = async (page: Page) => {
  const answered = page.waitForResponse('**/api/boards/b1/version');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await answered;
};

test('what changes in OneDrive appears by itself, keeping the focus', async ({ page }) => {
  await page.clock.install();
  const state = await fakeApi(page);
  await openBoard(page);
  const link = page.locator('[data-id="f1"] .open');
  await link.focus();
  state.sections[0]!.cards.push({ id: 'o1', name: 'Traída de OneDrive.pdf', size: 10, mimeType: 'application/pdf' });
  state.version = 'v2';
  await page.clock.runFor(16_000);
  await expect(column(page, 'Leemos').getByText('Traída de OneDrive')).toBeVisible();
  await expect(page.locator('#announcer')).toHaveText('El tablero se ha actualizado');
  await expect(link).toBeFocused();
});

test('without anything new to see, the board is neither read nor drawn again', async ({ page }) => {
  const state = await fakeApi(page);
  let reads = 0;
  page.on('request', (request) => request.url().endsWith('/api/boards/b1') && reads++);
  await openBoard(page);
  await page.locator('[data-id="f1"]').evaluate((card) => (card.dataset.same = 'yes'));
  await comeBack(page);
  expect(reads).toBe(1);
  // Another version, but only the addresses of the previews are others
  state.version = 'v2';
  state.sections[0]!.cards[0]!.thumbnail = 'https://thumbs.test/f1-again';
  await comeBack(page);
  await expect.poll(() => reads).toBe(2);
  await comeBack(page);
  expect(reads).toBe(2);
  await expect(page.locator('[data-id="f1"]')).toHaveAttribute('data-same', 'yes');
});

test('what changes in OneDrive waits while a dialog or a menu is open', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await page.locator('[data-id="f1"] .options').click();
  state.sections[0]!.cards.pop();
  state.version = 'v2';
  await comeBack(page);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-id="f3"]')).toHaveCount(1);
  await page.getByRole('menuitem', { name: 'Cambiar nombre' }).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('A medias');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(400);
  await expect(page.locator('[data-id="f3"]')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveValue('A medias');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await comeBack(page);
  await expect(page.locator('[data-id="f3"]')).toHaveCount(0);
});

test('a board deleted in OneDrive says so once, and stays on screen', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  let reads = 0;
  await page.route('**/api/boards/b1', (route) => {
    reads++;
    return route.fulfill({ status: 404, json: { error: 'Este tablero no existe o se ha borrado.' } });
  });
  state.version = 'v2';
  await comeBack(page);
  await expect(page.getByText('Este tablero no existe o se ha borrado.')).toHaveCount(1);
  await comeBack(page);
  await expect.poll(() => reads).toBe(2);
  await expect(page.getByText('Este tablero no existe o se ha borrado.')).toHaveCount(1);
  await expect(page.locator('[data-id="f1"]')).toBeVisible();
});

test('a pictogram is searched and put on a card and on a section, and taken away', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  const credits = page.getByText('Sergio Palao');
  await expect(credits).toBeHidden();

  await choose(page, 'Opciones de «El erizo»', 'Pictograma…');
  const dialog = page.getByRole('dialog', { name: 'Pictograma de «El erizo»' });
  await expect(dialog.getByRole('button', { name: 'Quitar pictograma' })).toBeHidden();
  const query = dialog.getByRole('textbox', { name: 'Buscar' });
  await expect(query).toHaveValue('El erizo');
  // The title is not sent anywhere until it is asked for
  await expect(dialog.getByRole('listitem')).toHaveCount(0);
  await query.fill('nada');
  await query.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('No hay ninguno');
  await query.fill('falla');
  await dialog.getByRole('button', { name: 'Buscar' }).click();
  await expect(dialog.getByRole('status')).toContainText('no responde');
  await query.fill('erizo');
  await query.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('Hay 2 pictogramas');
  await dialog.getByRole('button', { name: 'erizo', exact: true }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole('article').filter({ hasText: 'El erizo' });
  await expect(card.locator('.pictogram')).toHaveAttribute('src', '/api/pictograms/11');
  await expect(card.locator('> .icon')).toBeHidden();
  await expect(credits).toBeVisible();

  await choose(page, 'Opciones de la sección «Jugamos»', 'Pictograma…');
  await page.getByRole('dialog').getByRole('button', { name: 'Buscar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'animal' }).click();
  await expect(column(page, 'Jugamos').locator('.label .pictogram')).toHaveAttribute('src', '/api/pictograms/12');

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(() => overflow(page)).toBe(0);
  }

  await choose(page, 'Opciones de «El erizo»', 'Pictograma…');
  await page.getByRole('button', { name: 'Quitar pictograma' }).click();
  await expect(card.locator('.pictogram')).toHaveCount(0);
  await expect(card.locator('> .icon')).toBeVisible();
  expect(state.calls).toEqual([
    'PATCH /boards/b1/cards/f1 {"pictogram":11}',
    'PATCH /boards/b1/sections/s2 {"pictogram":12}',
    'PATCH /boards/b1/cards/f1 {"pictogram":null}',
  ]);
});

test('on a phone held sideways the pictograms can be reached and pressed', async ({ page }) => {
  const state = await fakeApi(page);
  await page.setViewportSize({ width: 660, height: 330 });
  await openBoard(page);
  await choose(page, 'Opciones de «El erizo»', 'Pictograma…');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Buscar' }).click();
  const found = dialog.getByRole('button', { name: 'animal' });
  await found.scrollIntoViewIfNeeded();
  await expect(found).toBeInViewport({ ratio: 1 });
  await found.click();
  await expect(dialog).toBeHidden();
  expect(state.calls).toEqual(['PATCH /boards/b1/cards/f1 {"pictogram":12}']);
});

test('easy reading is put and taken from the options, and only the presentation changes here', async ({ page }) => {
  const state = await fakeApi(page);
  await openBoard(page);
  await choose(page, 'Opciones del tablero', 'Poner lectura fácil');
  await expect(page.getByText('Lectura fácil puesta')).toBeVisible();
  await expect(page.locator('#columns')).not.toHaveClass(/is-easy/);
  await choose(page, 'Opciones del tablero', 'Presentar');
  await expect(page.locator('#presenter')).toHaveClass(/is-easy/);
  await page.keyboard.press('Escape');
  await choose(page, 'Opciones del tablero', 'Quitar lectura fácil');
  await expect.poll(() => state.easyRead).toBe(false);
});

/** Seven columns, more than any window has room for, and a site with a long address */
function manyColumns(state: Awaited<ReturnType<typeof fakeApi>>) {
  state.sections = Array.from({ length: 7 }, (_, i) => ({
    id: `c${i}`,
    name: `Columna ${i + 1}`,
    cards: [
      { id: `l${i}`, name: 'Relajación peces.url', size: 50, link: 'https://maestraymadreconfinada.actividadesdeinfantilyprimaria.blogspot.com/a' },
      { id: `m${i}`, name: 'Pictoeduca materiales.url', size: 50, link: 'https://ejemplo.es' },
    ],
  }));
}

test('the columns are always side by side and are gone through sideways, from 320 to 1280 px', async ({ page }) => {
  const state = await fakeApi(page);
  manyColumns(state);
  for (const width of [320, 375, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await openBoard(page);
    const tops = await page.locator('.column').evaluateAll((all) => all.map((one) => (one as HTMLElement).offsetTop));
    expect(tops).toHaveLength(7);
    expect(new Set(tops).size).toBe(1);
    // The page itself does not move sideways, and nothing sticks out of its card
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.card .text').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length)).toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/columns-${width}.png` });
  }
  const next = page.getByRole('button', { name: 'Columnas siguientes' });
  const previous = page.getByRole('button', { name: 'Columnas anteriores' });
  await expect(previous).toHaveAttribute('aria-disabled', 'true');
  for (let i = 0; i < 7 && (await next.getAttribute('aria-disabled')) === 'false'; i++) {
    const before = await page.locator('#columns').evaluate((strip) => strip.scrollLeft);
    await next.click();
    await expect.poll(() => page.locator('#columns').evaluate((strip) => strip.scrollLeft)).toBeGreaterThan(before);
    await page.waitForTimeout(500);
  }
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(column(page, 'Columna 7')).toBeInViewport({ ratio: 0.3 });
  // A change draws the board again without going back to the first column
  const before = await page.locator('#columns').evaluate((strip) => strip.scrollLeft);
  await page.locator('[data-id="l6"] .options').click();
  await page.getByRole('menuitem', { name: 'Bajar' }).click();
  await expect(said(page)).toContainText('2 de 2 en «Columna 7»');
  expect(await page.locator('#columns').evaluate((strip) => strip.scrollLeft)).toBe(before);
  await choose(page, 'Opciones del tablero', 'Ver como muro');
  await expect(next).toBeHidden();
});

test('a card held at the side of the window moves the columns', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  const state = await fakeApi(page);
  manyColumns(state);
  await openBoard(page);
  const handle = (await page.locator('[data-id="l0"] .handle').boundingBox())!;
  await page.mouse.move(handle.x + 10, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(600, handle.y + 20, { steps: 5 });
  await page.mouse.move(1000, handle.y + 20, { steps: 15 });
  await page.waitForTimeout(250);
  await page.mouse.move(1001, handle.y + 21);
  await expect.poll(() => page.locator('#columns').evaluate((strip) => strip.scrollLeft)).toBeGreaterThan(300);
  await page.mouse.up();
});

test('the buttons with words have an icon that screen readers skip', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await fakeApi(page);
  await openBoard(page);
  for (const name of ['Añadir', 'Añadir a «Leemos»', 'Presentar', 'Compartir', 'Opciones del tablero', 'Salir'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  for (const place of ['#board-options .button-icon', '.column .add .button-icon', '#board-present .button-icon', '#board-share .button-icon', '[data-sign-out] .button-icon'])
    await expect(page.locator(place).first()).toHaveAttribute('aria-hidden', 'true');
  await choose(page, 'Añadir', 'Nueva sección');
  await expect(page.locator('dgonmej-ui-dialog dgonmej-ui-button .button-icon')).toHaveCount(2);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dialog.png` });
  await page.keyboard.press('Escape');
  // Its text changes with what is being done
  await choose(page, 'Añadir a «Leemos»', 'Grabar audio');
  await expect(page.locator('#recorder-close .button-icon')).toHaveCount(1);
});

test('on a wide screen the columns start at the left and their buttons are at the right; the wall stays centred', async ({ page }) => {
  const state = await fakeApi(page);
  manyColumns(state);
  state.sections[2]!.cards[0]!.link = 'https://aulaabierta.arasaac.org/materiales';
  for (const width of [1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1100 });
    await openBoard(page);
    const edge = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
    expect((await edge('.column')).x).toBeLessThan(40);
    expect((await edge('.board-head')).x).toBeLessThan(40);
    const next = await edge('#columns-nav [data-step="1"]');
    expect(width - next.x - next.width).toBeLessThan(40);
    // In the line of the title, and without covering it
    const head = await edge('.board-head');
    expect(Math.abs(head.y + head.height / 2 - next.y - next.height / 2)).toBeLessThan(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wide-${width}.png` });
  }
  await expect(page.locator('[data-id="l2"] .text p wbr')).toHaveCount(2);
  await choose(page, 'Opciones del tablero', 'Ver como muro');
  await expect.poll(async () => (await page.locator('#columns').boundingBox())!.x).toBeGreaterThan(300);
  // A short address is not broken where there is little width
  expect((await page.locator('[data-id="m0"] .address').boundingBox())!.height).toBeLessThan(32);
  await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wide-wall.png` });
});

test('with a long title, the buttons of the columns do not cover it nor move what is below', async ({ page }) => {
  const state = await fakeApi(page);
  manyColumns(state);
  state.name = 'Recursos para las necesidades específicas de apoyo educativo del segundo ciclo';
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await openBoard(page);
    const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
    const [head, previous, strip] = [await box('.board-head'), await box('#columns-nav button'), await box('.column')];
    if (width >= 768) expect(previous.x).toBeGreaterThanOrEqual(head.x + head.width);
    else expect(previous.y).toBeGreaterThan(head.y + head.height - 8);
    expect(strip.y).toBeGreaterThan(head.y + head.height);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/title-${width}.png` });
  }
  // Down the page they are still in sight
  await page.evaluate(() => (document.querySelector<HTMLElement>('#columns')!.style.minHeight = '3000px'));
  await page.evaluate(() => scrollTo({ top: 1500, behavior: 'instant' }));
  await expect(page.getByRole('button', { name: 'Columnas siguientes' })).toBeInViewport();
});
