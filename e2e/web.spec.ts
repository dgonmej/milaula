/*
 * Every page loads without errors and without horizontal overflow, from phone to desktop. Milaula is light only
 * for now: with the system in dark mode it must still show its paper, not a half-dark page.
 */
import { expect, test, type Page } from '@playwright/test';

/*
 * No API in these tests: every /api/ call is answered here. Signed out by default; signedIn() fakes a session
 * with one board.
 */
const BOARD = {
  id: 'ABC123!s1',
  name: 'El bosque en otoño',
  sections: [
    { id: null, name: null, cards: [{ id: 'f1', name: 'Plan de la unidad.docx', size: 20480, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', webUrl: 'https://onedrive.live.com/f1' }] },
    { id: 's1', name: 'Leemos', cards: [{ id: 'f2', name: 'El erizo que no quería dormir.pdf', size: 2400000, mimeType: 'application/pdf', webUrl: 'https://onedrive.live.com/f2' }] },
    { id: 's2', name: 'Jugamos', cards: [] },
  ],
};

async function signedOut(page: Page) {
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'Inicia sesión' } }));
}

async function signedIn(page: Page) {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/api/boards') return route.fulfill({ json: { boards: [{ id: BOARD.id, name: BOARD.name, items: 3 }] } });
    if (path === `/api/boards/${encodeURIComponent(BOARD.id)}`) return route.fulfill({ json: BOARD });
    return route.fulfill({ status: 404, json: { error: 'Este tablero no existe o se ha borrado.' } });
  });
}

const PAGES = ['/', '/entrar/'];
const WIDTHS = [320, 375, 768, 1280];
const SCHEMES = ['light', 'dark'] as const;

/** How much sticks out horizontally (0 if nothing) and the element responsible, for the error message */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const excess = document.documentElement.scrollWidth - width;
    if (excess <= 0) return { excess: 0, culprit: '' };
    const culprit = [...document.querySelectorAll('body *')].find((el) => el.getBoundingClientRect().right > width + 1);
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList.length ? `.${[...el.classList].join('.')}` : ''}`;
    return { excess, culprit: culprit ? describe(culprit) : '' };
  });
}

for (const scheme of SCHEMES)
  for (const width of WIDTHS)
    test(`pages at ${width} px with the system in ${scheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const errors: string[] = [];
      // The browser logs the expected 401 of /api/auth/me when signed out; that one is not an error of the page
      page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 401') && errors.push(`${page.url()}: ${m.text()}`));
      page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
      await signedOut(page);
      for (const path of PAGES) {
        const res = await page.goto(path);
        expect(res?.status(), path).toBe(200);
        await expect(page.locator('main')).toBeVisible();
        await expect(page.locator('h1')).toHaveCount(1);
        const { excess, culprit } = await overflow(page);
        expect(excess, `${path} overflows by ${excess} px because of ${culprit}`).toBe(0);
        // The paper stays light whatever the system mode
        const paper = await page.locator('main .paper').first().evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(paper).toBe('rgb(255, 253, 246)');
      }
      expect(errors).toEqual([]);
    });

test('the example board shows its three columns with their cards', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Leemos', 'Miramos y escuchamos', 'Jugamos']) {
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
  }
  await expect(page.getByRole('article')).toHaveCount(6);
});

test('the titles use the school handwriting and the text Lexend', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => ({
    title: getComputedStyle(document.querySelector('h1')!).fontFamily,
    text: getComputedStyle(document.querySelector('.intro p')!).fontFamily,
    loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')),
  }));
  expect(fonts.title).toContain('Schoolbell');
  expect(fonts.text).toContain('Lexend');
  expect(fonts.loaded).toEqual(expect.arrayContaining(['Schoolbell', 'Lexend Variable']));
});

test('an unknown address shows the 404 page with a way back', async ({ page }) => {
  const res = await page.goto('/no-existe/');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Esta página no está en el corcho');
  await expect(page.getByRole('link', { name: 'Volver al inicio' })).toBeVisible();
});

test('keyboard users can skip to the content', async ({ page }) => {
  await page.goto('/');
  // Safari only moves to links with Tab when Option is held (or with its «Press Tab to highlight» setting)
  await page.keyboard.press('Alt+Tab');
  await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
});

test('without a session, the boards send you to sign in and back', async ({ page }) => {
  await signedOut(page);
  await page.goto('/tableros/');
  await expect(page).toHaveURL(/\/entrar\/\?volver=%2Ftableros%2F$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
});

test('signing in with a wrong password says so', async ({ page }) => {
  await page.route('**/api/**', (route) =>
    route.request().url().endsWith('/api/auth/login')
      ? route.fulfill({ status: 401, json: { error: 'El correo o la contraseña no son correctos' } })
      : route.fulfill({ status: 401, json: { error: 'Inicia sesión' } }),
  );
  await page.goto('/entrar/');
  await page.getByLabel('Correo').fill('m@e.es');
  await page.getByLabel('Contraseña').fill('mal');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText('El correo o la contraseña no son correctos');
});

for (const back of ['//ejemplo.com/', '/%09/ejemplo.com/', '/%5C/ejemplo.com/', 'https://ejemplo.com/'])
  test(`a «volver» outside the site is ignored: ${back}`, async ({ page }) => {
    await signedIn(page);
    await page.goto(`/entrar/?volver=${back}`);
    await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/tableros\/$/);
  });

for (const width of WIDTHS)
  test(`a board at ${width} px: its columns and cards, no overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signedIn(page);
    await page.goto('/tableros/');
    await page.getByRole('link', { name: BOARD.name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(BOARD.name);
    for (const name of ['Para empezar', 'Leemos', 'Jugamos']) {
      await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'El erizo que no quería dormir', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Plan de la unidad', exact: true })).toBeVisible();
    await expect(page.getByText('PDF, 2,3 MB')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Añadir a «Jugamos»' })).toBeVisible();
    await expect(page.getByText('Maestra')).toBeVisible();
    const { excess, culprit } = await overflow(page);
    expect(excess, `overflows by ${excess} px because of ${culprit}`).toBe(0);
  });

test('a board that does not exist says so', async ({ page }) => {
  await signedIn(page);
  await page.goto('/tablero/?id=NOPE');
  await expect(page.getByRole('status')).toHaveText('Este tablero no existe o se ha borrado.');
});

test('the footer is at the bottom of the window or, on a long page, after everything', async ({ page }) => {
  // A system in dark mode changes nothing: there is only a light theme
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'Sin sesión' } }));
  for (const path of ['/', '/entrar/', '/no-existe/']) {
    await page.goto(path);
    for (const [width, height] of [[1280, 1400], [375, 1800], [320, 400], [1280, 400]] as const) {
      await page.setViewportSize({ width, height });
      const place = () =>
        page.evaluate(() => {
          scrollTo(0, 0);
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          return { left: document.documentElement.scrollHeight - Math.round(box('.foot').bottom), clear: box('.foot').top >= box('main').bottom - 1 };
        });
      await expect.poll(place, { message: `${path} ${width}×${height}` }).toEqual({ left: 0, clear: true });
    }
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light only');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toMatch(/^(light only|only light)$/);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.paper')!).backgroundColor)).toBe('rgb(255, 253, 246)');
  }
});

test('the example board is gone through sideways with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto('/');
  const next = page.getByRole('button', { name: 'Columnas siguientes' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.locator('.columns').evaluate((strip) => strip.scrollLeft)).toBeGreaterThan(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/home-800.png`, fullPage: true });
  // With room for all of them there is nowhere to go
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(next).toBeHidden();
});
