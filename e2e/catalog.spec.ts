/* The boards as a catalogue (ML-31): covers, search and filters, and choosing them. The API is answered here. */
import { expect, test, type Page } from '@playwright/test';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const MANY = [
  { id: 'b1', name: 'El árbol en otoño', items: 3, color: 'green', pictogram: 11, subject: 'environment', grade: 'infant4' },
  { id: 'b2', name: 'Sumamos', items: 1, color: 'blue', subject: 'math', grade: 'primary1' },
  { id: 'b3', name: 'Restamos', items: 0, subject: 'math', grade: 'primary2' },
  { id: 'b4', name: 'Rutinas', items: 2 },
  { id: 'b5', name: 'Cuentos para leer juntos en la biblioteca del colegio', items: 8, color: 'purple', subject: 'language' },
  { id: 'b6', name: 'Los colores', items: 4 },
];

async function fakeApi(page: Page, boards: object[]) {
  const sent: string[] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api', '');
    if (request.method() !== 'GET') sent.push(`${request.method()} ${path} ${request.postData()}`);
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/pictograms') return route.fulfill({ json: { pictograms: [{ id: 11, name: 'árbol' }] } });
    if (path.startsWith('/pictograms/')) return route.fulfill({ body: PIXEL, contentType: 'image/png' });
    if (path === '/boards' && request.method() === 'GET') return route.fulfill({ json: { boards } });
    if (path === '/boards') return route.fulfill({ status: 201, json: { id: 'b1', name: 'Nuevo' } });
    if (path === '/boards/b1/version') return route.fulfill({ json: {} });
    if (path === '/boards/b1' && request.method() === 'GET') {
      return route.fulfill({ json: { id: 'b1', name: 'Nuevo', layout: 'columns', easyRead: false, color: 'green', grade: 'infant4', sections: [] } });
    }
    return route.fulfill({ json: {} });
  });
  return sent;
}

const names = (page: Page) => page.locator('#boards .board:visible h2');

test('boards are found by name without accents, and by subject and school year together', async ({ page }) => {
  await fakeApi(page, MANY);
  await page.goto('/tableros/');
  await expect(names(page)).toHaveCount(6);
  await expect(page.locator('#pictogram-credits')).toBeVisible();

  const search = page.getByLabel('Buscar por nombre');
  await search.fill('ARBOL');
  await expect(names(page)).toHaveText(['El árbol en otoño']);
  await expect(page.getByText('1 de 6 tableros')).toBeVisible();
  await search.fill('');

  await page.locator('#filter-subject').selectOption('math');
  await expect(names(page)).toHaveText(['Sumamos', 'Restamos']);
  await page.locator('#filter-grade').selectOption('primary2');
  await expect(names(page)).toHaveText(['Restamos']);

  await search.fill('zzz');
  await expect(names(page)).toHaveCount(0);
  await expect(page.getByText('Ningún tablero coincide')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).press('Enter');
  await expect(names(page)).toHaveCount(6);
  await expect(search).toBeFocused();
});

test('with few boards there are no filters, and those without details look as always', async ({ page }) => {
  await fakeApi(page, [{ id: 'b4', name: 'Rutinas', items: 2 }]);
  await page.goto('/tableros/');
  await expect(names(page)).toHaveText(['Rutinas']);
  await expect(page.locator('#filters')).toBeHidden();
  await expect(page.locator('.cover')).toBeHidden();
  await expect(page.locator('#pictogram-credits')).toBeHidden();
});

test('a new board can be given subject, year, colour and pictogram', async ({ page }) => {
  const sent = await fakeApi(page, []);
  await page.goto('/tableros/');
  await page.getByRole('button', { name: 'Crear tablero' }).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('El árbol');
  await page.getByLabel('Materia (opcional)').selectOption('math');
  await page.getByLabel('Curso (opcional)').selectOption('primary3');
  await page.getByRole('radio', { name: 'Verde' }).check();
  // With the keyboard: the button opens its dialog, it does not create the board
  const pick = page.getByRole('button', { name: 'Elegir pictograma…' });
  const picker = page.locator('#pictograms');
  await pick.press('Enter');
  // Escape closes only the one on top
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(page.getByRole('radio', { name: 'Verde' })).toBeChecked();
  await pick.press('Enter');
  await expect(picker.getByRole('textbox')).toHaveValue('El árbol');
  await picker.getByRole('button', { name: 'Buscar' }).click();
  await picker.getByRole('button', { name: 'árbol' }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole('button', { name: 'Cambiar pictograma…' })).toBeVisible();
  expect(sent).toEqual([]);
  await page.locator('dgonmej-ui-dialog').getByRole('button', { name: 'Crear tablero' }).click();
  await expect.poll(() => sent).toEqual(['POST /boards {"name":"El árbol","color":"green","pictogram":11,"subject":"math","grade":"primary3"}']);
});

test('the menu of a board changes its cover, subject and year', async ({ page }) => {
  const sent = await fakeApi(page, []);
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Portada, materia y curso…' }).click();
  await expect(page.getByRole('radio', { name: 'Verde' })).toBeChecked();
  await page.getByRole('radio', { name: 'Ninguno' }).check();
  await page.getByLabel('Materia (opcional)').selectOption('arts');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect.poll(() => sent).toEqual(['PATCH /boards/b1 {"details":{"color":null,"pictogram":null,"subject":"arts","grade":"infant4"}}']);
});

for (const [width, height] of [[320, 640], [375, 700], [660, 330], [1280, 800]] as const) {
  test(`the catalogue and the dialog fit at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await fakeApi(page, MANY);
    await page.goto('/tableros/');
    await expect(names(page)).toHaveCount(6);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `../log/ml31-list-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Crear tablero' }).click();
    await expect(page.getByRole('radio', { name: 'Verde' })).toBeVisible();
    await page.screenshot({ path: `../log/ml31-dialog-${width}.png` });
    const action = page.locator('dgonmej-ui-dialog').getByRole('button', { name: 'Crear tablero' });
    await action.scrollIntoViewIfNeeded();
    await expect(action).toBeInViewport();
    await page.screenshot({ path: `../log/ml31-dialog-end-${width}.png` });
  });
}
