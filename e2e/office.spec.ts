/*
 * Office documents (ML-30): the API and Microsoft's viewer are answered here. The real viewer cannot be tried from a
 * development machine, which Microsoft cannot reach.
 */
import { expect, test, type Page } from '@playwright/test';

const TOKEN = 'a'.repeat(43);
const VIEWER = 'https://view.officeapps.live.com/op/embed.aspx?src=x';
const TOO_BIG = 'Este documento es demasiado grande para verlo aquí (10 MB como mucho).';
const card = { id: 'f1', name: 'Plan.docx', size: 2000, mimeType: 'application/msword' };
const board = (webUrl?: string) => ({
  id: 'b1',
  name: 'El bosque',
  layout: 'columns',
  sections: [{ id: 's1', name: 'Leemos', cards: [{ ...card, webUrl }] }],
});

const places = [
  { name: 'the board', url: '/tablero/?id=b1', data: '/boards/b1', viewer: '/boards/b1/cards/f1/viewer' },
  { name: 'the secret link', url: `/ver/#${TOKEN}`, data: `/shared/${TOKEN}`, viewer: `/shared/${TOKEN}/cards/f1/viewer` },
];

/** answer: what the API says when asked for the viewer. Returns what has been asked for */
async function fakes(page: Page, place: (typeof places)[number], answer: () => { status?: number; json: object }) {
  const asked = { viewer: 0, microsoft: 0 };
  await page.route('https://view.officeapps.live.com/**', (route) => {
    asked.microsoft++;
    return route.fulfill({ body: '<p>Documento simulado</p>', contentType: 'text/html' });
  });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === place.data) {
      return route.fulfill({ json: board(place.data.startsWith('/boards') ? 'https://onedrive.live.com/f1' : undefined) });
    }
    if (path === place.viewer) {
      asked.viewer++;
      return route.fulfill(answer());
    }
    return route.fulfill({ json: {} });
  });
  return asked;
}

for (const place of places) {
  test(`an Office document opens and closes in ${place.name}, asking Microsoft only then`, async ({ page }) => {
    const asked = await fakes(page, place, () => ({ json: { src: VIEWER } }));
    await page.goto(place.url);
    const open = page.getByRole('button', { name: 'Plan', exact: true });
    await expect(open).toBeVisible();
    expect(asked).toEqual({ viewer: 0, microsoft: 0 });

    await open.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Plan' });
    await expect(dialog.getByText('Este documento se muestra con el visor de Microsoft.')).toBeVisible();
    const frame = dialog.locator('iframe');
    await expect(frame).toHaveAttribute('src', VIEWER);
    await expect(frame).toHaveAttribute('title', 'Plan');
    await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(frame).toHaveAttribute('sandbox', /allow-scripts/);
    await expect(dialog.frameLocator('iframe').getByText('Documento simulado')).toBeVisible();
    await expect(dialog.locator('.spinner')).toHaveCount(0);

    for (const width of [320, 375, 660, 1280]) {
      await page.setViewportSize({ width, height: width === 660 ? 330 : 720 });
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }

    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('iframe')).toHaveCount(0);
  });

  test(`an Office document too big says so in ${place.name} and still can be had`, async ({ page }) => {
    const asked = await fakes(page, place, () => ({ status: 413, json: { error: TOO_BIG } }));
    await page.goto(place.url);
    await page.getByRole('button', { name: 'Plan', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Plan' });
    await expect(dialog.getByRole('status')).toContainText(TOO_BIG);
    const link = place.data.startsWith('/boards') ? 'Abrir en OneDrive' : 'Descargar el archivo';
    await expect(dialog.getByRole('link', { name: link })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
    expect(asked.microsoft).toBe(0);
  });

  test(`an Office document that fails can be tried again in ${place.name}`, async ({ page }) => {
    let fail = true;
    await fakes(page, place, () => (fail ? { status: 502, json: { error: 'OneDrive no responde.' } } : { json: { src: VIEWER } }));
    await page.goto(place.url);
    await page.getByRole('button', { name: 'Plan', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Plan' });
    await expect(dialog.getByRole('status')).toContainText('OneDrive no responde.');
    fail = false;
    await dialog.getByRole('button', { name: 'Reintentar' }).click();
    await expect(dialog.locator('iframe')).toBeVisible();
    await expect(dialog.getByRole('status')).toBeHidden();
  });
}
