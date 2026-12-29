/*
 * Printing a board (ML-19): what goes on paper and when the print dialog opens. The API is answered here.
 */
import { expect, test, type Page } from '@playwright/test';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

type Card = { id: string; name: string; size: number; mimeType?: string; link?: string; text?: string; color?: string; pictogram?: number; x?: number; y?: number };
type Section = { id: string | null; name: string | null; cards: Card[] };

const CARDS: Card[] = [
  { id: 'f1', name: 'El erizo.pdf', size: 2400, mimeType: 'application/pdf' },
  { id: 'f2', name: 'La ardilla.png', size: 900, mimeType: 'image/png', pictogram: 11 },
  { id: 'f3', name: 'Sonidos.url', size: 60, link: 'https://www.ejemplo.es/sonidos' },
  { id: 'f4', name: 'Coge una hoja', size: 0, text: 'Coge una hoja\ny dibuja un árbol', color: 'yellow' },
];

async function open(page: Page, { sections, layout = 'columns', broken = false, hold }: { sections: Section[]; layout?: string; broken?: boolean; hold?: Promise<void> }) {
  // The dialog of the browser cannot be driven: it is only noted that it was asked for, and what was there then
  await page.addInitScript(() => {
    const asked: number[] = [];
    Object.assign(window, { asked });
    window.print = () => {
      dispatchEvent(new Event('beforeprint'));
      asked.push(document.querySelectorAll('#print-sheet img:not([hidden])').length);
    };
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path === '/boards/b1/version') return route.fulfill({ json: { version: 'v1' } });
    if (path === '/boards/b1') return route.fulfill({ json: { id: 'b1', name: 'El bosque', version: 'v1', layout, easyRead: false, sections } });
    if (path.endsWith('/content') || path.startsWith('/pictograms/')) {
      await hold;
      return broken ? route.fulfill({ status: 502, json: {} }) : route.fulfill({ body: PIXEL, contentType: 'image/png' });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/tablero/?id=b1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('El bosque');
}

const choosePrint = async (page: Page) => {
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Imprimir o guardar en PDF' }).click();
};
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number[] }).asked);

const two: Section[] = [
  { id: 's1', name: 'Leemos', cards: CARDS.slice(0, 3) },
  { id: 's2', name: 'Jugamos', cards: CARDS.slice(3) },
];

test('prints the cards in order, once the pictures are there, and nothing else', async ({ page }) => {
  let release!: () => void;
  await open(page, { sections: two, hold: new Promise<void>((resolve) => (release = resolve)) });
  await choosePrint(page);
  await expect(page.getByText('Preparando la impresión…')).toBeVisible();
  expect(await asked(page)).toEqual([]);
  release();
  // The photo and its pictogram
  await expect.poll(() => asked(page)).toEqual([2]);

  await page.emulateMedia({ media: 'print' });
  const sheet = page.locator('#print-sheet');
  await expect(sheet.locator('h1, h2, h3, .print-note')).toHaveText(['El bosque', 'Leemos', 'El erizo', 'La ardilla', 'Sonidos', 'Jugamos', 'Coge una hoja\ny dibuja un árbol']);
  await expect(sheet).toContainText('Enlace a ejemplo.es: https://www.ejemplo.es/sonidos');
  await expect(sheet).toContainText('ARASAAC');
  await expect(page.locator('header.top')).toBeHidden();
  await expect(page.locator('#columns')).toBeHidden();
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('a picture that cannot be had does not stop the printing', async ({ page }) => {
  await open(page, { sections: two, broken: true });
  await choosePrint(page);
  await expect.poll(() => asked(page)).toEqual([0]);
  await expect(page.getByText('Alguna imagen no se ha podido cargar')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-sheet img')).toHaveCount(0);
  await expect(page.locator('#print-sheet .print-card').nth(1).locator('.print-icon')).toBeVisible();
});

test('an empty wall, and the print of the browser itself', async ({ page }) => {
  await open(page, { sections: [], layout: 'wall' });
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-sheet')).toContainText('Este tablero está vacío.');
  await expect(page.locator('#print-sheet')).not.toContainText('ARASAAC');
});

test('a wall goes in the order of the columns', async ({ page }) => {
  const sections = [{ id: 's1', name: 'Leemos', cards: [{ ...CARDS[0]!, x: 900, y: 900 }, { ...CARDS[2]!, x: 0, y: 0 }] }];
  await open(page, { sections, layout: 'wall' });
  await choosePrint(page);
  await expect.poll(() => asked(page)).toHaveLength(1);
  await expect(page.locator('#print-sheet h3')).toHaveText(['El erizo', 'Sonidos']);
});
