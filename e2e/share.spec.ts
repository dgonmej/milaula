/*
 * Sharing and presenting (ML-13 with ML-07): the API is answered here. What the secret link allows is tested in
 * milaula-api; here, what the pages ask for and show.
 */
import { expect, test, type Page } from '@playwright/test';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const TOKEN = 'a'.repeat(43);
const BROKEN = 'Este enlace no funciona. Pide uno nuevo a quien te lo dio.';

const cards = () => [
  { id: 'note~1', name: 'Hola a todos', size: 0, text: 'Hola a todos', color: 'yellow' },
  { id: 'f1', name: 'La ardilla.png', size: 900, mimeType: 'image/png' },
  { id: 'f2', name: 'Sonidos.url', size: 60, link: 'https://www.ejemplo.es/sonidos' },
  { id: 'f3', name: 'Plan.docx', size: 2000, mimeType: 'application/msword' },
];

/** What the link gives; returns every request made to the API */
async function sharedApi(page: Page, layout = 'columns', easyRead = false) {
  const asked: string[] = [];
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(`${route.request().method()} ${path}`);
    if (path.endsWith('/thumbnail') || path.endsWith('/content') || path.includes('/pictograms/')) return route.fulfill({ body: PIXEL, contentType: 'image/png' });
    if (path !== `/api/shared/${TOKEN}`) return route.fulfill({ status: 404, json: { error: BROKEN } });
    const [note, image, link, document] = cards();
    return route.fulfill({
      json: {
        name: 'El bosque',
        layout,
        easyRead,
        sections: [{ id: 's1', name: 'Leemos', pictogram: easyRead ? 21 : undefined, cards: [{ ...note, pictogram: easyRead ? 22 : undefined }, { ...image, thumbnail: true, pictogram: easyRead ? 22 : undefined }, link, document] }],
      },
    });
  });
  return asked;
}

test('the link shows the board only to look, unlisted, asking only for what it shares', async ({ page }) => {
  const asked = await sharedApi(page);
  await page.goto(`/ver/#${TOKEN}`);
  await expect(page.getByRole('heading', { name: 'El bosque' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  await expect(page.getByRole('button', { name: /Opciones|Añadir/ })).toHaveCount(0);
  await expect(page.locator('.handle')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Plan' })).toHaveAttribute('href', `/api/shared/${TOKEN}/cards/f3/content`);
  await expect(page.locator('.card .thumb:visible')).toHaveAttribute('src', `/api/shared/${TOKEN}/cards/f1/thumbnail`);

  await page.getByRole('button', { name: 'La ardilla', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'La ardilla' });
  await expect(viewer.getByRole('img', { name: 'La ardilla' })).toBeVisible();
  await expect(viewer.getByRole('link', { name: 'Abrir en OneDrive' })).toBeHidden();
  expect(asked.filter((request) => !request.startsWith(`GET /api/shared/${TOKEN}`))).toEqual([]);
});

test('a link that no longer works says so', async ({ page }) => {
  await sharedApi(page);
  await page.goto(`/ver/#${'b'.repeat(43)}`);
  await expect(page.getByRole('status')).toHaveText(BROKEN);
  await expect(page.getByRole('button', { name: 'Presentar' })).toBeHidden();
});

test('presenting goes card by card with the keyboard, the buttons and the finger', async ({ page }) => {
  await sharedApi(page);
  await page.goto(`/ver/#${TOKEN}`);
  await page.getByRole('button', { name: 'Presentar' }).click();
  const show = page.getByRole('dialog', { name: 'Presentación del tablero' });
  await expect(show).toContainText('1 de 4');
  await expect(show.locator('.slide-note')).toHaveText('Hola a todos');
  await expect(show.getByRole('button', { name: 'Anterior' })).toBeDisabled();

  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('img', { name: 'La ardilla' })).toBeVisible();
  await show.getByRole('button', { name: 'Siguiente' }).click();
  await expect(show.getByRole('link', { name: 'Abrir ejemplo.es' })).toBeVisible();
  await page.keyboard.press('PageDown');
  await expect(show).toContainText('4 de 4');
  await expect(show.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await expect(show).toContainText('3 de 4');

  // The focus was on what goes away with its card: the arrows still work
  await show.getByRole('link', { name: 'Abrir ejemplo.es' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(show).toContainText('4 de 4');
  await page.keyboard.press('ArrowLeft');
  await expect(show).toContainText('3 de 4');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('ArrowLeft');
  await expect(show).toContainText('2 de 4');
  await page.keyboard.press('ArrowRight');
  await expect(show).toContainText('3 de 4');

  const swipe = (from: number, to: number) =>
    show.locator('#presenter-stage').evaluate(
      (stage, [start, end]) => {
        const at = (type: string, clientX: number) =>
          stage.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', clientX, clientY: 200, bubbles: true }));
        at('pointerdown', start!);
        at('pointerup', end!);
      },
      [from, to],
    );
  await swipe(300, 100);
  await expect(show).toContainText('4 de 4');
  await swipe(100, 300);
  await expect(show).toContainText('3 de 4');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the wall and the presentation fit from 320 to 1280 px', async ({ page }) => {
  await sharedApi(page, 'wall');
  await page.goto(`/ver/#${TOKEN}`);
  await expect(page.getByRole('article')).toHaveCount(4);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(overflow).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 320, height: 600 });
  await page.getByRole('button', { name: 'Presentar' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Siguiente' })).toBeInViewport();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test('a link is made, shown with its QR, copied, changed and cancelled', async ({ page }) => {
  let token: string | null = null;
  let made = 0;
  await page.route('**/api/**', (route) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/boards/b1') {
      return route.fulfill({ json: { id: 'b1', name: 'El bosque', sections: [{ id: null, name: null, cards: [cards()[0]] }] } });
    }
    if (path === '/boards/b1/share') {
      if (method === 'DELETE') {
        token = null;
        return route.fulfill({ status: 204 });
      }
      if (method === 'PUT' || (method === 'POST' && !token)) token = String(++made).repeat(43);
      return route.fulfill({ json: { shared: Boolean(token), token } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'Opciones del tablero', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Compartir…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Compartir tablero' });
  await dialog.getByRole('button', { name: 'Crear enlace' }).click();
  const address = dialog.getByRole('textbox', { name: 'Enlace' });
  await expect(address).toHaveValue(new RegExp(`/ver/#${'1'.repeat(43)}$`));
  await expect(dialog.getByRole('img', { name: 'Código QR del enlace' }).locator('svg path')).toBeVisible();
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByRole('status')).toHaveText(/copiado|seleccionado/);

  const confirm = page.locator('dgonmej-ui-dialog');
  await dialog.getByRole('button', { name: 'Cambiar enlace' }).click();
  await confirm.getByRole('button', { name: 'Cambiar enlace' }).click();
  await expect(address).toHaveValue(new RegExp(`/ver/#${'2'.repeat(43)}$`));
  await dialog.getByRole('button', { name: 'Anular enlace' }).click();
  await confirm.getByRole('button', { name: 'Anular enlace' }).click();
  await expect(address).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Crear enlace' })).toBeVisible();
});

test('the board itself can be presented', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    return route.fulfill({ json: { id: 'b1', name: 'El bosque', sections: [{ id: null, name: null, cards: [cards()[0]] }] } });
  });
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'Opciones del tablero', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Presentar' }).click();
  await expect(page.getByRole('dialog', { name: 'Presentación del tablero' })).toContainText('Hola a todos');
});

test('in easy reading: pictograms, one thing under another and no data of the files', async ({ page }) => {
  const asked = await sharedApi(page, 'columns', true);
  await page.goto(`/ver/#${TOKEN}`);
  await expect(page.locator('.label .pictogram')).toHaveAttribute('src', `/api/shared/${TOKEN}/pictograms/21`);
  await expect(page.locator('.card .pictogram')).toHaveCount(2);
  await expect(page.getByText('Hola a todos').last()).toBeVisible();
  await expect(page.getByText('Enlace a ejemplo.es')).toBeHidden();
  await expect(page.getByText('Sergio Palao')).toBeVisible();
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const lefts = await page.locator('.card').evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
  }
  await page.getByRole('button', { name: 'Presentar' }).click();
  const show = page.getByRole('dialog', { name: 'Presentación del tablero' });
  await expect(show.locator('.slide-note .pictogram')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('heading', { name: 'La ardilla' }).locator('.pictogram')).toBeVisible();
  expect(asked.filter((request) => !request.startsWith(`GET /api/shared/${TOKEN}`))).toEqual([]);
});

test('a wall in easy reading is a list in reading order', async ({ page }) => {
  await sharedApi(page, 'wall', true);
  await page.goto(`/ver/#${TOKEN}`);
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(page.locator('#columns')).not.toHaveClass(/is-wall/);
  const tops = await page.locator('.card').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().top));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
});
