/*
 * The timeline (ML-14): numbered steps in the order of the columns, on the board, on its secret link and on paper.
 * The API is answered here.
 */
import { expect, test, type Page } from '@playwright/test';

const TOKEN = 'a'.repeat(43);

async function open(page: Page, { layout = 'timeline', easyRead = false, path = '/tablero/?id=b1' } = {}) {
  type Card = { id: string; name: string; size: number; text?: string; mimeType?: string };
  const state: { layout: string; sections: { id: string; name: string; cards: Card[] }[] } = {
    layout,
    sections: [
      {
        id: 's1',
        name: 'Por la mañana',
        cards: [
          { id: 'n1', name: 'Me levanto', size: 0, text: 'Me levanto' },
          { id: 'n2', name: 'Desayuno', size: 0, text: 'Desayuno' },
        ],
      },
      { id: 's2', name: 'En el cole', cards: [{ id: 'f1', name: 'Un cuento muy largo para leer todos juntos.pdf', size: 2400, mimeType: 'application/pdf' }] },
    ],
  };
  await page.addInitScript(() => {
    window.print = () => dispatchEvent(new Event('beforeprint'));
  });
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    const board = { id: 'b1', name: 'Mi día', version: 'v1', layout: state.layout, easyRead, sections: state.sections };
    if (at === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (at === '/boards/b1/version') return route.fulfill({ json: { version: 'v1' } });
    if (at === `/shared/${TOKEN}`) return route.fulfill({ json: board });
    if (at === '/boards/b1' && request.method() === 'PATCH') {
      state.layout = request.postDataJSON().layout;
      return route.fulfill({ json: {} });
    }
    if (at === '/boards/b1') return route.fulfill({ json: board });
    const [, moved] = /\/cards\/([^/]+)\/move$/.exec(at) ?? [];
    if (moved) {
      const { sectionId, before } = request.postDataJSON();
      const from = state.sections.find((section) => section.cards.some(({ id }) => id === moved))!;
      const [card] = from.cards.splice(from.cards.findIndex(({ id }) => id === moved), 1);
      const to = state.sections.find(({ id }) => id === sectionId)!;
      const index = to.cards.findIndex(({ id }) => id === before);
      to.cards.splice(index === -1 ? to.cards.length : index, 0, card!);
    }
    return route.fulfill({ json: {} });
  });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mi día');
}

const steps = (page: Page) => page.locator('#columns .card').evaluateAll((cards) => cards.map((card) => `${card.querySelector('.step')?.textContent} ${(card as HTMLElement).dataset.id}`));
const choose = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('the three layouts are offered, and the steps are numbered from one stage to the next', async ({ page }) => {
  await open(page, { layout: 'columns' });
  await expect(page.locator('.step')).toHaveCount(0);
  await choose(page, 'Ver como línea de tiempo');
  await expect(page.locator('#columns')).toHaveClass(/is-timeline/);
  expect(await steps(page)).toEqual(['Paso 1 n1', 'Paso 2 n2', 'Paso 3 f1']);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Por la mañana', 'En el cole']);
  await expect(page.getByText('El tablero se ve como línea de tiempo')).toBeAttached();

  await choose(page, 'Ver como muro');
  await expect(page.locator('#columns')).not.toHaveClass(/is-timeline/);
  await expect(page.locator('.step')).toHaveCount(0);
  await choose(page, 'Ver en columnas');
  await expect(page.locator('#columns')).not.toHaveClass(/is-wall|is-timeline/);
});

test('moving a card with the keyboard renumbers the steps', async ({ page }) => {
  await open(page);
  const options = page.getByRole('button', { name: 'Opciones de «Desayuno»' });
  await options.focus();
  await page.keyboard.press('Enter');
  const up = page.getByRole('menuitem', { name: 'Subir' });
  await up.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => steps(page)).toEqual(['Paso 1 n2', 'Paso 2 n1', 'Paso 3 f1']);
});

test('the steps fit from 320 to 1280 px, each number at the side of its card', async ({ page }) => {
  await open(page);
  for (const width of [320, 375, 660, 1280]) {
    await page.setViewportSize({ width, height: width === 660 ? 330 : 800 });
    await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
    // Crossing 48rem draws the board again: an element taken just before is no longer on the page
    await expect(async () => {
      const card = (await page.locator('#columns .card').first().boundingBox())!;
      const step = (await page.locator('.step').first().boundingBox())!;
      expect(step.x).toBeGreaterThanOrEqual(0);
      expect(step.x + step.width).toBeLessThanOrEqual(card.x);
    }).toPass({ timeout: 5000 });
  }
});

test('the secret link shows the same steps, also in easy reading and when presenting', async ({ page }) => {
  await open(page, { easyRead: true, path: `/ver/#${TOKEN}` });
  await expect(page.locator('#columns')).toHaveClass(/is-timeline/);
  expect(await steps(page)).toEqual(['Paso 1 n1', 'Paso 2 n2', 'Paso 3 f1']);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Presentar' }).click();
  const show = page.getByRole('dialog', { name: 'Presentación del tablero' });
  await expect(show).toContainText('1 de 3');
  await expect(show.locator('.slide-note')).toHaveText('Me levanto');
});

test('on paper, one numbered step under another', async ({ page }) => {
  await open(page);
  await choose(page, 'Imprimir o guardar en PDF');
  await expect(page.locator('#print-sheet')).toBeAttached();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-sheet .print-step')).toHaveText(['Paso 1', 'Paso 2', 'Paso 3']);
  const boxes = await page.locator('#print-sheet .print-card').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().x));
  expect(new Set(boxes).size).toBe(1);
});
