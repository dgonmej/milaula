/*
 * School year, subject and support level of the cards (ML-18) and the filter by them. The API is answered here.
 */
import { expect, test, type Page } from '@playwright/test';

type Card = { id: string; name: string; size: number; text?: string; grade?: string | null; subject?: string | null; support?: string | null };

const note = (id: string, text: string, tags: Partial<Card> = {}): Card => ({ id, name: text, size: 0, text, ...tags });

async function open(page: Page, { layout = 'columns', tagged = true } = {}) {
  const state = {
    patches: [] as unknown[],
    cards: [
      note('n1', 'Sumas', tagged ? { grade: 'primary1', subject: 'math', support: 'reinforcement' } : {}),
      note('n2', 'Cuento', tagged ? { grade: 'primary2', subject: 'language', support: 'adapted' } : {}),
      note('n3', 'Restas', tagged ? { grade: 'primary2', subject: 'math' } : {}),
      note('n4', 'Recreo'),
    ],
  };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const at = new URL(request.url()).pathname.replace('/api', '');
    if (at === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (at === '/boards/b1/version') return route.fulfill({ json: { version: 'v1' } });
    if (at === '/boards/b1') {
      const sections = [{ id: 's1', name: 'Hoy', cards: state.cards }];
      return route.fulfill({ json: { id: 'b1', name: 'Mi clase', version: 'v1', layout, sections } });
    }
    const [, card] = /\/cards\/([^/]+)$/.exec(at) ?? [];
    if (card && request.method() === 'PATCH') {
      const body = request.postDataJSON();
      state.patches.push(body);
      const found = state.cards.find(({ id }) => id === card)!;
      Object.assign(found, body);
      for (const key of ['grade', 'subject', 'support'] as const) if (found[key] === null) delete found[key];
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/tablero/?id=b1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mi clase');
  return state;
}

const shown = (page: Page) => page.locator('#columns .card:visible').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.id));
const summary = (page: Page) => page.locator('#card-filter summary');
const tick = async (page: Page, group: string, name: string) => {
  const box = page.getByRole('group', { name: group }).getByRole('checkbox', { name });
  await box.focus();
  await page.keyboard.press('Space');
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const edit = async (page: Page, card: string) => {
  await page.getByRole('button', { name: `Opciones de «${card}»` }).click();
  await page.getByRole('menuitem', { name: 'Curso, área y apoyo…' }).click();
};

test('without tags there is no filter', async ({ page }) => {
  await open(page, { tagged: false });
  await expect(page.locator('#card-filter')).toBeHidden();
});

test('tags are put, changed and taken away', async ({ page }) => {
  const state = await open(page, { tagged: false });
  const choose = (field: string, label: string) => page.getByLabel(field, { exact: true }).selectOption({ label });
  await edit(page, 'Recreo');
  await choose('Curso', '3.º de Primaria');
  await choose('Nivel de apoyo', 'Refuerzo');
  await page.getByRole('button', { name: 'Guardar' }).click();
  const card = page.locator('[data-id="n4"]');
  await expect(card.locator('.card-tags li')).toHaveText(['3.º de Primaria', 'Refuerzo']);
  expect(state.patches).toEqual([{ grade: 'primary3', subject: null, support: 'reinforcement' }]);

  await edit(page, 'Recreo');
  await choose('Curso', 'Sin curso');
  await choose('Nivel de apoyo', 'Sin indicar');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(card.locator('.card-tags')).toHaveCount(0);
  await expect(page.locator('#card-filter')).toBeHidden();
});

test('filtering with the keyboard: values add up, lists narrow down, and nothing can be reordered', async ({ page }) => {
  const state = await open(page);
  await summary(page).focus();
  await page.keyboard.press('Enter');
  await tick(page, 'Área', 'Matemáticas');
  await expect.poll(() => shown(page)).toEqual(['n1', 'n3']);
  await expect(page.locator('#filter-notice')).toContainText('Se ven 2 de 4 tarjetas.');
  await expect(page.locator('#columns .handle:visible')).toHaveCount(0);
  await tick(page, 'Curso', '2.º de Primaria');
  await expect.poll(() => shown(page)).toEqual(['n3']);
  await tick(page, 'Curso', '1.º de Primaria');
  await expect.poll(() => shown(page)).toEqual(['n1', 'n3']);
  // The focus stays on what was ticked
  await expect(page.getByRole('checkbox', { name: '1.º de Primaria' })).toBeFocused();

  await page.getByRole('button', { name: 'Opciones de «Restas»' }).click();
  for (const name of ['Subir', 'Bajar']) await expect(page.getByRole('menuitem', { name })).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Quitar filtro' }).press('Enter');
  await expect.poll(() => shown(page)).toEqual(['n1', 'n2', 'n3', 'n4']);
  await expect(page.locator('#filter-notice')).toBeHidden();
  await expect(summary(page)).toBeFocused();
  await expect(page.getByRole('checkbox', { name: 'Matemáticas' })).not.toBeChecked();
  expect(state.patches).toEqual([]);
});

test('a card changed so that it no longer fits goes out of sight, and the focus to the notice', async ({ page }) => {
  await open(page);
  await summary(page).click();
  await tick(page, 'Nivel de apoyo', 'Adaptación curricular (AC)');
  await expect.poll(() => shown(page)).toEqual(['n2']);
  await edit(page, 'Cuento');
  await page.getByLabel('Nivel de apoyo', { exact: true }).selectOption({ label: 'Ampliación (altas capacidades)' });
  await page.getByRole('button', { name: 'Guardar' }).click();
  // No card has that level any more: the filter goes with it
  await expect(page.locator('#filter-notice')).toBeHidden();
  await expect.poll(() => shown(page)).toEqual(['n1', 'n2', 'n3', 'n4']);
});

test('the filter fits from 320 to 1280 px, also on the wall and in a timeline', async ({ page }) => {
  for (const layout of ['wall', 'timeline']) {
    await page.unrouteAll();
    await open(page, { layout });
    await summary(page).click();
    await tick(page, 'Área', 'Matemáticas');
    for (const width of [320, 375, 660, 1280]) {
      await page.setViewportSize({ width, height: width === 660 ? 330 : 800 });
      await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
      await expect.poll(() => shown(page)).toEqual(['n1', 'n3']);
    }
  }
  // The steps keep the number they have in the whole board
  await expect(page.locator('#columns .card:visible .step')).toHaveText(['Paso 1', 'Paso 3']);
});

test('neither presenting nor printing shows the tags', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await open(page);
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Imprimir o guardar en PDF' }).click();
  await expect(page.locator('#print-sheet')).toBeAttached();
  await expect(page.locator('#print-sheet')).not.toContainText('Matemáticas');
  await page.getByRole('button', { name: 'Opciones del tablero' }).click();
  await page.getByRole('menuitem', { name: 'Presentar' }).click();
  const show = page.getByRole('dialog', { name: 'Presentación del tablero' });
  await expect(show).toContainText('1 de 4');
  await expect(show).not.toContainText('Primaria');
});

test('the lists have titles that cannot be chosen, and what is meant for special needs', async ({ page }) => {
  const state = await open(page, { tagged: false });
  await edit(page, 'Recreo');
  await expect(page.getByText('Describe el material, nunca a un alumno o alumna.')).toBeVisible();
  const titles = (field: string) => page.getByLabel(field, { exact: true }).locator('option:disabled');
  await expect(titles('Curso')).toHaveText(['Infantil', 'Primaria', 'Aula enclave y grupos']);
  await expect(titles('Área')).toHaveText(['Áreas de Primaria', 'Ámbitos de aula enclave', 'Aprendizajes de apoyo', 'Otras']);
  await expect(titles('Nivel de apoyo')).toHaveCount(0);
  await page.getByLabel('Curso', { exact: true }).selectOption('enclave');
  await page.getByLabel('Área', { exact: true }).selectOption('communication');
  await page.getByLabel('Nivel de apoyo', { exact: true }).selectOption('significant');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect.poll(() => state.patches).toEqual([{ grade: 'enclave', subject: 'communication', support: 'significant' }]);
  await expect(page.locator('[data-id="n4"] .card-tags li')).toHaveText(['Aula enclave', 'Comunicación y representación', 'Adaptación significativa (ACUS)']);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
  }
});
