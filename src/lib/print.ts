/*
 * A board on paper or as a PDF (ML-19), with the print dialog of the browser. What is printed is not the board on the
 * screen but a sheet made for it from the same data: section after section, each with its cards, also for a wall.
 * styles/print.css shows it instead of the page.
 */
import { cardPath, type Board, type CardItem } from './api.ts';
import { baseName, describe, site, size, webAddress } from './files.ts';
import { working } from './loading.ts';
import { pictogramUrl } from './pictograms.ts';

/** After this long, what has not arrived is left out */
const IMAGES_MS = 30_000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

type Sheet = {
  element: HTMLElement;
  /** When every picture has arrived or failed */
  ready: Promise<unknown>;
  missing: number;
};

let sheet: Sheet | undefined;
let made = '';

function make(boardId: string, board: Board) {
  sheet?.element.remove();
  const element = el('div');
  element.id = 'print-sheet';
  const current: Sheet = { element, ready: Promise.resolve(), missing: 0 };
  const coming: Promise<void>[] = [];

  /** A picture, with another address to try if the first one fails; loaded() when it is there */
  const picture = (className: string, sources: string[], loaded?: () => void) => {
    const image = new Image();
    image.className = className;
    image.alt = '';
    image.hidden = true;
    coming.push(
      new Promise((resolve) => {
        image.onload = () => {
          image.hidden = false;
          loaded?.();
          resolve();
        };
        image.onerror = () => {
          const next = sources.shift();
          if (next) return void (image.src = next);
          current.missing++;
          image.remove();
          resolve();
        };
      }),
    );
    image.src = sources.shift()!;
    return image;
  };

  const card = (item: CardItem) => {
    const note = item.text !== undefined;
    const { kind, what, viewer } = note ? { kind: 'note', what: '', viewer: undefined } : describe(item);
    const box = el('article', 'print-card');
    if (item.color) box.dataset.color = item.color;
    // A photo is seen whole; of the rest, its icon and its name
    if (viewer === 'image') {
      const sources = [`/api${cardPath(boardId, item.id)}/content`, ...(item.thumbnail ? [item.thumbnail] : [])];
      box.append(picture('print-photo', sources, () => box.classList.add('has-photo')));
    }
    if (item.pictogram) box.append(picture('pictogram', [pictogramUrl(item.pictogram)], () => box.classList.add('has-pictogram')));
    // The same drawing as on the board
    const icon = document.querySelector<HTMLTemplateElement>(`template[data-card="${kind}"]`)?.content.querySelector('.icon svg');
    if (icon) {
      const holder = el('span', 'print-icon');
      holder.append(icon.cloneNode(true));
      box.append(holder);
    }
    if (note) box.append(el('p', 'print-note', item.text));
    else {
      const page = webAddress(item.link);
      box.append(el('h3', '', baseName(item.name)));
      box.append(el('p', 'print-detail', page ? `${viewer ? what : `Enlace a ${site(page)}`}: ${page}` : `${what}, ${size(item.size)}`));
    }
    return box;
  };

  element.append(el('h1', 'hand', board.name));
  // A timeline is read from top to bottom: one numbered card per row
  const timeline = board.layout === 'timeline';
  element.classList.toggle('is-timeline', timeline);
  let steps = 0;
  const entry = (item: CardItem) => {
    const box = card(item);
    if (timeline) box.prepend(el('p', 'print-step', `Paso ${++steps}`));
    return box;
  };
  const inRow = timeline ? 1 : 2;
  for (const section of board.sections) {
    const block = el('section');
    const title = el('h2', 'hand');
    if (section.pictogram) title.append(picture('pictogram', [pictogramUrl(section.pictogram)]));
    title.append(section.name ?? 'Para empezar');
    // The title goes with the first row, not alone at the foot of a page
    const start = el('div', 'print-start');
    start.append(title, ...section.cards.slice(0, inRow).map(entry));
    block.append(start, ...section.cards.slice(inRow).map(entry));
    element.append(block);
  }
  if (board.sections.length === 0) element.append(el('p', '', 'Este tablero está vacío.'));

  const pictograms = board.sections.some((section) => section.pictogram || section.cards.some((item) => item.pictogram));
  const credits = document.querySelector<HTMLElement>('#pictogram-credits');
  if (pictograms && credits) {
    const copy = credits.cloneNode(true) as HTMLElement;
    copy.removeAttribute('id');
    copy.classList.add('print-credits');
    copy.hidden = false;
    element.append(copy);
  }

  current.ready = Promise.all(coming);
  document.body.append(element);
  document.body.classList.add('can-print');
  return current;
}

/** The sheet of the board as it is now; the one there is, if nothing has changed since */
function sheetOf(boardId: string, board: Board, again = false) {
  // The addresses of the thumbnails are others on every reading
  const key = JSON.stringify(board, (name, value) => (name === 'thumbnail' ? Boolean(value) : name === 'version' ? undefined : value));
  if (again || !sheet || key !== made) sheet = make(boardId, board);
  made = key;
  return sheet;
}

/** For the print of the browser itself (its menu, ⌘P): the sheet is made then, with whatever pictures arrive in time */
export function printable(boardId: string, board: () => Board) {
  addEventListener('beforeprint', () => sheetOf(boardId, board()));
}

let preparing = false;

/** Waits for the pictures and opens the print dialog; missing() if some could not be had */
export async function printBoard(boardId: string, board: Board, missing: () => void) {
  if (preparing) return;
  preparing = true;
  const end = working('Preparando la impresión…');
  const current = sheetOf(boardId, board, true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, IMAGES_MS, 'late')));
  const result = await Promise.race([Promise.all([current.ready, document.fonts.ready]), late]);
  clearTimeout(timer);
  end();
  preparing = false;
  if (result === 'late' || current.missing) missing();
  window.print();
}
