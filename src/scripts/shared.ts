/*
 * The board a secret link shows (ML-13): the same cards as the board, only to look at them. It asks the API for nothing
 * but /api/shared/<token>.
 */
import { api, ApiError, messageOf, type Board, type CardItem } from '../lib/api.ts';
import { columnsNav } from '../lib/columns-nav.ts';
import { baseName, breakable, describe, site, size, webAddress } from '../lib/files.ts';
import { canRetry, pageLoading, retryButton } from '../lib/loading.ts';
import { pictogramImage, showCredits } from '../lib/pictograms.ts';
import { present } from '../lib/present.ts';
import { numberSteps } from '../lib/timeline.ts';
import { view } from '../lib/viewer.ts';
import { inReadingOrder, layOut } from './wall.ts';

/** As the API gives it: of a preview, only whether there is one */
type SharedCard = Omit<CardItem, 'thumbnail'> & { thumbnail?: boolean };
type SharedBoard = Omit<Board, 'id' | 'sections'> & {
  sections: (Omit<Board['sections'][number], 'cards'> & { cards: SharedCard[] })[];
};

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const nameEl = find('#board-name');
const status = find('#status');
const columns = find('#columns');
columnsNav(columns);
const pins = ['red', 'blue', 'green', 'yellow'];
const tilts = [-1, 1.2, 0.8, -1.4, 1, -0.6];

const token = location.hash.slice(1);
const path = `/shared/${encodeURIComponent(token)}`;
const fileUrl = (card: CardItem, what = 'content') => `/api${path}/cards/${encodeURIComponent(card.id)}/${what}`;

const pictogramUrl = (id: number) => `/api${path}/pictograms/${id}`;

const clone = (selector: string) =>
  find<HTMLTemplateElement>(selector).content.firstElementChild!.cloneNode(true) as HTMLElement;

function cardElement(card: CardItem, i: number) {
  const note = card.text !== undefined;
  const { kind, what, viewer } = note ? { kind: 'note', what: '', viewer: undefined } : describe(card);
  const name = note ? card.name : baseName(card.name);
  const element = clone(`template[data-card="${kind}"]`);
  element.dataset.id = card.id;
  if (card.color) element.dataset.color = card.color;
  element.style.setProperty('--tilt', `${tilts[i % tilts.length]}deg`);
  element.querySelector('.pin circle')?.setAttribute('fill', `var(--ml-${pins[i % pins.length]})`);
  // Nothing to change from here
  element.querySelector('.tools')!.remove();

  const link = element.querySelector<HTMLAnchorElement>('.open');
  const page = webAddress(card.link);
  if (link && viewer) {
    const button = document.createElement('button');
    button.type = 'button';
    // The attributes carry the scope of Card's styles
    for (const { name: key, value } of link.attributes) if (key === 'class' || key.startsWith('data-astro')) button.setAttribute(key, value);
    button.textContent = name;
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', async () => {
      await view(card, viewer, fileUrl(card));
      button.focus();
    });
    link.replaceWith(button);
  } else if (link) {
    link.textContent = name;
    link.href = page ?? fileUrl(card);
    link.rel = 'noopener noreferrer';
  }
  const detail = element.querySelector('p')!;
  if (!note && page && !viewer) detail.append('Enlace a ', breakable(site(page)));
  else detail.textContent = note ? card.text! : page ? what : `${what}, ${size(card.size)}`;

  if (card.pictogram) element.querySelector('.text')!.before(pictogramImage(pictogramUrl(card.pictogram)));

  const thumb = element.querySelector<HTMLImageElement>('.thumb')!;
  if (card.thumbnail) {
    thumb.hidden = false;
    thumb.onerror = () => (thumb.hidden = true);
    thumb.dataset.loading = '';
    thumb.onload = () => delete thumb.dataset.loading;
    thumb.src = card.thumbnail;
  }
  return element;
}

function sectionElement({ name, pictogram }: { name: string; pictogram?: number }, cards: HTMLElement[], s: number) {
  const column = document.createElement('section');
  column.className = 'column';
  column.setAttribute('aria-label', name);
  const head = document.createElement('div');
  head.className = 'column-head';
  const label = clone(`template[data-label="${s % 3}"]`);
  label.style.setProperty('--tilt', `${s % 2 ? 1 : -1.2}deg`);
  label.querySelector('h2')!.textContent = name;
  if (pictogram) label.append(pictogramImage(pictogramUrl(pictogram)));
  head.append(label);
  const list = document.createElement('div');
  list.className = 'cards';
  list.append(...cards);
  column.append(head, list);
  return column;
}

function draw(board: SharedBoard) {
  document.title = `${board.name} | Milaula`;
  nameEl.textContent = board.name;
  const sections = board.sections.map((section) => ({
    name: section.name ?? 'Para empezar',
    pictogram: section.pictogram,
    cards: section.cards.map(({ thumbnail, ...card }): CardItem => ({
      ...card,
      thumbnail: thumbnail ? fileUrl(card as CardItem, 'thumbnail') : undefined,
    })),
  }));
  const all = sections.flatMap((section) => section.cards);
  const wall = board.layout === 'wall';
  const ordered = wall ? inReadingOrder(all) : all;
  const easyRead = Boolean(board.easyRead);

  columns.classList.toggle('is-easy', easyRead);
  columns.classList.toggle('is-wall', wall && !easyRead);
  columns.classList.toggle('is-timeline', board.layout === 'timeline');
  if (wall && easyRead) {
    // One card under another, in the order the wall is read
    const list = document.createElement('div');
    list.className = 'cards';
    list.append(...ordered.map(cardElement));
    columns.replaceChildren(...(all.length > 0 ? [list] : []));
  } else if (wall) {
    const elements = ordered.map(cardElement);
    columns.replaceChildren(...elements);
    layOut(columns, all);
    // Cards get their height a moment later, and it changes with the width
    const resized = new ResizeObserver(() => layOut(columns, all));
    for (const element of elements) resized.observe(element);
  } else {
    let i = 0;
    columns.replaceChildren(
      ...sections.map((section, s) => sectionElement(section, section.cards.map((card) => cardElement(card, i++)), s)),
    );
    if (board.layout === 'timeline') numberSteps(columns);
  }

  showCredits([...(wall ? [] : sections), ...all].some(({ pictogram }) => pictogram));
  status.hidden = columns.childElementCount > 0;
  status.textContent = 'Este tablero está vacío.';
  const button = find('#present');
  button.hidden = all.length === 0;
  button.addEventListener('ui-click', () => present(ordered, { file: fileUrl, pictogram: pictogramUrl, easyRead }));
}

// Another link opened in the same tab only changes what is after the «#»
addEventListener('hashchange', () => location.reload());

const loaded = pageLoading('Cargando el tablero…');
try {
  if (!token) throw new ApiError('Este enlace no está completo. Pide uno nuevo a quien te lo dio.', 404);
  const board = await api<SharedBoard>(path);
  loaded();
  draw(board);
} catch (error) {
  loaded();
  nameEl.textContent = 'No se ha podido abrir';
  status.textContent = messageOf(error);
  if (canRetry(error)) status.append(' ', retryButton(() => location.reload()));
  status.hidden = false;
  status.classList.add('is-error');
}
