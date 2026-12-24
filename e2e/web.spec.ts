/*
 * Every page loads without errors and without horizontal overflow, from phone to desktop. Milaula is light only
 * for now: with the system in dark mode it must still show its paper, not a half-dark page.
 */
import { expect, test, type Page } from '@playwright/test';

const PAGES = ['/'];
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
      page.on('console', (m) => m.type() === 'error' && errors.push(`${page.url()}: ${m.text()}`));
      page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
      for (const path of PAGES) {
        const res = await page.goto(path);
        expect(res?.status(), path).toBe(200);
        await expect(page.locator('main')).toBeVisible();
        await expect(page.locator('h1')).toHaveCount(1);
        const { excess, culprit } = await overflow(page);
        expect(excess, `${path} overflows by ${excess} px because of ${culprit}`).toBe(0);
        // The paper stays light whatever the system mode
        const paper = await page.locator('.intro').evaluate((el) => getComputedStyle(el).backgroundColor);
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
