/*
 * Waiting (ML-29): the API is answered here late, or with a failure.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const TOKEN = 'a'.repeat(43);
const SLOW = 'Está tardando más de lo normal…';
const board = {
  id: 'b1',
  name: 'El bosque',
  layout: 'columns',
  sections: [{ id: 's1', name: 'Leemos', cards: [{ id: 'f2', name: 'La ardilla.png', size: 900, mimeType: 'image/png' }] }],
};

/** An answer held until it is let go */
function held() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

/** handle answers what it wants to change; the rest goes as usual */
async function fakeApi(page: Page, handle: (path: string, method: string, route: Route) => Promise<boolean> | boolean = () => false) {
  await page.route('**/api/**', async (route) => {
    const method = route.request().method();
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (await handle(path, method, route)) return;
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/boards') return route.fulfill({ json: { boards: [{ id: 'b1', name: 'El bosque', items: 1 }] } });
    if (path === '/boards/b1/version') return route.fulfill({ json: {} });
    if (path === '/boards/b1' || path === `/shared/${TOKEN}`) return route.fulfill({ json: board });
    if (path.endsWith('/content')) return route.fulfill({ body: PIXEL, contentType: 'image/png' });
    return route.fulfill({ json: {} });
  });
}

for (const [name, url, waited] of [
  ['the list', '/tableros/', '/boards'],
  ['a board', '/tablero/?id=b1', '/boards/b1'],
  ['the secret link', `/ver/#${TOKEN}`, `/shared/${TOKEN}`],
] as const) {
  test(`${name} shows sheets while it loads and says when it takes long`, async ({ page }) => {
    const answer = held();
    await fakeApi(page, async (path) => {
      if (path === waited) await answer.promise;
      return false;
    });
    await page.clock.install();
    await page.goto(url);
    await page.clock.runFor(400);
    await expect(page.locator('#loading .sheet').first()).toBeVisible();
    await expect(page.locator('#loading [role="status"]')).toContainText('Cargando');
    await page.clock.runFor(8000);
    await expect(page.getByText(SLOW)).toBeVisible();
    answer.release();
    await expect(page.locator('#loading')).toHaveCount(0);
    await expect(page.getByText('El bosque').first()).toBeVisible();
  });

  test(`${name} that fails can be tried again`, async ({ page }) => {
    let fail = true;
    await fakeApi(page, async (path, _method, route) => {
      if (path !== waited || !fail) return false;
      await route.fulfill({ status: 502, json: { error: 'OneDrive no responde.' } });
      return true;
    });
    await page.goto(url);
    await expect(page.getByText('OneDrive no responde.')).toBeVisible();
    await expect(page.locator('#loading')).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByText('El bosque').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
  });
}

test('a dialog that is saving cannot be sent twice and says when it takes long', async ({ page }) => {
  const answer = held();
  let sent = 0;
  await fakeApi(page, async (path, method, route) => {
    if (path !== '/boards' || method !== 'POST') return false;
    sent++;
    await answer.promise;
    await route.fulfill({ status: 409, json: { error: 'Ya hay un tablero con ese nombre.' } });
    return true;
  });
  await page.goto('/tableros/');
  await page.getByRole('button', { name: 'Crear tablero' }).click();
  const dialog = page.locator('dgonmej-ui-dialog');
  await dialog.getByLabel('Nombre').fill('Repetido');
  // Only now: the dialog opens on a frame, which the clock of the test would hold
  await page.clock.install();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  const button = page.locator('dgonmej-ui-button[aria-busy="true"]');
  await expect(button).toHaveAttribute('disabled', '');
  await page.clock.runFor(8500);
  await expect(dialog.getByRole('status')).toHaveText(SLOW);
  expect(sent).toBe(1);
  answer.release();
  await expect(dialog.getByRole('alert')).toHaveText('Ya hay un tablero con ese nombre.');
  await expect(button).toHaveCount(0);
});

test('a file that does not arrive can be asked for again', async ({ page }) => {
  let fail = true;
  const answer = held();
  await fakeApi(page, async (path, _method, route) => {
    if (!path.endsWith('/content')) return false;
    await answer.promise;
    if (!fail) return false;
    await route.fulfill({ status: 502, body: '' });
    return true;
  });
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'La ardilla', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'La ardilla' });
  await expect(viewer.getByRole('status')).toHaveText('Cargando…');
  await expect(viewer.locator('.spinner')).toBeVisible();
  answer.release();
  await expect(viewer.getByRole('status')).toContainText('No se puede ver aquí.');
  fail = false;
  await viewer.getByRole('button', { name: 'Reintentar' }).click();
  await expect(viewer.getByRole('img', { name: 'La ardilla' })).toBeVisible();
  await expect(viewer.locator('.spinner')).toHaveCount(0);
  await expect(viewer.getByRole('status')).toBeHidden();
});

test('a change of the board that fails says so and can be tried again', async ({ page }) => {
  let fail = true;
  const answer = held();
  const asked: string[] = [];
  await fakeApi(page, async (path, method, route) => {
    if (method !== 'PATCH') return false;
    asked.push(path);
    if (!fail) return false;
    await answer.promise;
    await route.fulfill({ status: 502, json: { error: 'OneDrive no responde.' } });
    return true;
  });
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Ver como muro' }).click();
  await expect(page.getByText('Cambiando el tablero…')).toBeVisible();
  answer.release();
  const notice = page.getByRole('alert').filter({ hasText: 'OneDrive no responde.' });
  await expect(notice).toBeVisible();
  await expect(page.getByText('Cambiando el tablero…')).toHaveCount(0);
  fail = false;
  await notice.getByRole('button', { name: 'Reintentar' }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => asked).toEqual(['/boards/b1', '/boards/b1']);
});

test('the secret link of a board that cannot be read can be asked for again', async ({ page }) => {
  let fail = true;
  await fakeApi(page, async (path, _method, route) => {
    if (path !== '/boards/b1/share') return false;
    if (fail) await route.fulfill({ status: 502, json: { error: 'No responde.' } });
    else await route.fulfill({ json: { shared: false, token: null } });
    return true;
  });
  await page.goto('/tablero/?id=b1');
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Compartir…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Compartir tablero' });
  await expect(dialog.getByRole('status')).toHaveText('No responde.');
  fail = false;
  await dialog.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.locator('#share-create')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
});

test('a short wait does not flash anything', async ({ page }) => {
  await fakeApi(page);
  await page.clock.install();
  await page.goto('/tableros/');
  await expect(page.getByRole('link', { name: 'El bosque' })).toBeVisible();
  await page.clock.runFor(9000);
  await expect(page.getByText(SLOW)).toHaveCount(0);
  await expect(page.getByText('Cargando')).toHaveCount(0);
});
