/* Videos and files from elsewhere (ML-33), seen inside Milaula: YouTube, Vimeo and Google Drive are answered here. */
import { expect, test, type Page } from '@playwright/test';
import { embedOf } from '../src/lib/embeds.ts';

const TOKEN = 'a'.repeat(43);
const VIDEO = 'https://www.youtube.com/watch?v=abcdefghi_1&t=1m5s';
const PLAYER = 'https://www.youtube-nocookie.com/embed/abcdefghi_1?rel=0&hl=es&start=65';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const places = [
  { name: 'the board', url: '/tablero/?id=b1', data: '/boards/b1', thumbnail: '/api/previews/x' as string | boolean },
  { name: 'the secret link', url: `/ver/#${TOKEN}`, data: `/shared/${TOKEN}`, thumbnail: true },
];

/** Returns what has been asked of other websites */
async function open(page: Page, place: (typeof places)[number]) {
  const asked: { url: string; referer?: string }[] = [];
  await page.route(/^https:\/\/(www\.youtube-nocookie\.com|player\.vimeo\.com|drive\.google\.com)\//, (route) => {
    asked.push({ url: route.request().url(), referer: route.request().headers().referer });
    return route.fulfill({ body: '<p>Simulado</p>', contentType: 'text/html' });
  });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api', '');
    if (path === '/auth/me') return route.fulfill({ json: { id: 1, email: 'm@e.es', name: 'Maestra', role: 'teacher' } });
    if (path.startsWith('/previews/') || path.endsWith('/thumbnail')) return route.fulfill({ body: PIXEL, contentType: 'image/png' });
    if (path !== place.data) return route.fulfill({ json: {} });
    const link = (id: string, name: string, address: string) => ({ id, name: `${name}.url`, size: 60, link: address, thumbnail: place.thumbnail });
    return route.fulfill({
      json: {
        id: 'b1',
        name: 'Recursos',
        layout: 'columns',
        sections: [
          {
            id: 's1',
            name: 'Vemos',
            cards: [
              link('v1', 'Los números', VIDEO),
              link('d1', 'Bajo la nieve', 'https://drive.google.com/file/d/abcdefghijk_123/view?usp=sharing'),
              link('w1', 'Didactilam', 'https://didactilam.com/'),
            ],
          },
        ],
      },
    });
  });
  await page.goto(place.url);
  await expect(page.locator('#columns .card')).toHaveCount(3);
  return asked;
}

for (const place of places) {
  test(`a video is seen in ${place.name}, asking YouTube only then`, async ({ page }) => {
    const asked = await open(page, place);
    const [video, file, web] = ['v1', 'd1', 'w1'].map((id) => page.locator(`[data-id="${id}"]`));
    await expect(video!).toContainText('Vídeo de YouTube');
    await expect(file!).toContainText('Archivo de Google Drive');
    await expect(web!).toContainText('Enlace a didactilam.com');
    await expect(web!.locator('.thumb')).toBeVisible();
    await expect(web!.getByRole('link', { name: 'Didactilam' })).toHaveAttribute('href', 'https://didactilam.com/');
    expect(asked).toEqual([]);

    const button = video!.getByRole('button', { name: 'Los números', exact: true });
    await button.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Los números' });
    const frame = dialog.locator('iframe');
    await expect(frame).toHaveAttribute('src', PLAYER);
    await expect(frame).toHaveAttribute('title', 'Los números');
    await expect(dialog.frameLocator('iframe').getByText('Simulado')).toBeVisible();
    await expect(dialog.locator('.spinner')).toHaveCount(0);
    await expect(dialog.getByRole('link', { name: 'Abrir en YouTube' })).toHaveAttribute('href', VIDEO);
    // It is told the site, never the page: on the secret link, that would be giving it away
    expect(asked).toEqual([{ url: PLAYER, referer: `${new URL(page.url()).origin}/` }]);
    for (const width of [320, 375, 660, 1280]) {
      await page.setViewportSize({ width, height: width === 660 ? 330 : 720 });
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const box = (await frame.boundingBox())!;
      expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.05);
    }
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test(`presenting ${place.name} shows the video when asked to, and the image of a page`, async ({ page }) => {
    const asked = await open(page, place);
    if (place.data.startsWith('/boards')) await page.getByRole('button', { name: 'Presentar' }).click();
    else await page.locator('#present').click();
    const show = page.getByRole('dialog', { name: 'Presentación del tablero' });
    const start = show.getByRole('button', { name: 'Ver el vídeo' });
    await expect(start.locator('img')).toBeVisible();
    expect(asked).toEqual([]);
    await start.click();
    await expect(show.locator('iframe')).toHaveAttribute('src', PLAYER);
    await expect(show.getByRole('link', { name: 'Abrir en youtube.com' })).toBeVisible();
    for (const width of [320, 660, 1280]) {
      await page.setViewportSize({ width, height: width === 660 ? 330 : 720 });
      expect(await show.locator('#presenter-stage').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await show.getByRole('button', { name: 'Siguiente' }).click();
    await expect(show.locator('iframe')).toHaveCount(0);
    await expect(show.getByRole('button', { name: 'Ver el archivo' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(show.locator('img')).toBeVisible();
    await expect(show.getByRole('link', { name: 'Abrir didactilam.com' })).toBeVisible();
    expect(asked).toHaveLength(1);
  });
}

test('only addresses of the list are seen inside, and nothing else of them goes through', () => {
  const src = (address: string) => embedOf(address)?.src;
  const youtube = 'https://www.youtube-nocookie.com/embed/abcdefghi_1?rel=0&hl=es';
  for (const address of ['https://youtu.be/abcdefghi_1?si=zz', 'https://m.youtube.com/watch?app=desktop&v=abcdefghi_1', 'https://www.youtube.com/shorts/abcdefghi_1', 'https://www.youtube.com/live/abcdefghi_1', 'https://www.youtube.com/embed/abcdefghi_1']) {
    expect(src(address), address).toBe(youtube);
  }
  expect(src('https://youtu.be/abcdefghi_1?t=90')).toBe(`${youtube}&start=90`);
  expect(src('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871?dnt=1');
  expect(src('https://vimeo.com/76979871/ab12cd34ef')).toBe('https://player.vimeo.com/video/76979871?dnt=1&h=ab12cd34ef');
  expect(src('https://drive.google.com/open?id=abcdefghijk_123')).toBe('https://drive.google.com/file/d/abcdefghijk_123/preview');
  for (const address of ['https://www.youtube.com/@canal', 'https://www.youtube.com/watch?v=x"onload=1', 'https://youtube.com.malo.es/watch?v=abcdefghi_1', 'https://drive.google.com/drive/folders/abcdefghijk_123', 'https://vimeo.com/canales', 'javascript:alert(1)', 'https://ejemplo.es', '']) {
    expect(src(address), address).toBeUndefined();
  }
});
