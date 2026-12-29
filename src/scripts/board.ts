/*
 * One board: draws its columns and cards from the templates of the page and handles everything that can be done with
 * them (add, see, rename, move, delete). After each change it is read again from the API, which is who knows.
 */
import Sortable from 'sortablejs';
import {
  api,
  ApiError,
  boardPath,
  cardPath,
  messageOf,
  requireUser,
  send,
  showUser,
  type Board,
  type CardColor,
  type CardItem,
  type Layout,
} from '../lib/api.ts';
import { cardFilter, TAG_LISTS, tagList } from '../lib/card-tags.ts';
import { choices, type Details } from '../lib/catalog.ts';
import { columnsNav } from '../lib/columns-nav.ts';
import { copiedBoard, startCopy } from '../lib/copy-board.ts';
import { coverForm } from '../lib/cover.ts';
import { ask } from '../lib/dialogs.ts';
import { isYouTubePage } from '../lib/embeds.ts';
import { baseName, breakable, describe, site, size, webAddress } from '../lib/files.ts';
import { canRetry, failed, forgetFailure, pageLoading, retryButton, SLOW, SLOW_MS, spinner, working } from '../lib/loading.ts';
import { choosePictogram, pictogramImage, pictogramUrl, showCredits } from '../lib/pictograms.ts';
import { present } from '../lib/present.ts';
import { printable, printBoard } from '../lib/print.ts';
import { recordAudio } from '../lib/recorder.ts';
import { share } from '../lib/share.ts';
import { numberSteps } from '../lib/timeline.ts';
import { enqueue } from '../lib/upload-queue.ts';
import { uploadFile } from '../lib/upload.ts';
import { view } from '../lib/viewer.ts';
import { currentPlaces, dragOnWall, inReadingOrder, layOut, narrow, swapped, withPlace, type Place, type Placed } from './wall.ts';

type Section = Board['sections'][number];
type MenuItem = { value: string; label: string; icon?: string; destructive?: boolean; disabled?: boolean } | { separator: true };
type Ui = HTMLElement & { updateComplete?: Promise<unknown> };
type Menu = HTMLElement & { items: MenuItem[] };
type Toast = HTMLElement & { show(message: string, options?: { variant?: string }): void };

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const nameEl = find('#board-name');
const status = find('#status');
const columns = find('#columns');
columnsNav(columns);
const picker = find<HTMLInputElement>('#picker');
const camera = find<HTMLInputElement>('#camera');
const toast = find<Toast>('#toast');
const announcer = find('#announcer');
const pins = ['red', 'blue', 'green', 'yellow'];
const tilts = [-1, 1.2, 0.8, -1.4, 1, -0.6];
const LOOSE = 'Para empezar';
/** In the list of sections, where null cannot be a value */
const LOOSE_VALUE = 'loose';
const NO_COLOR = 'none';
const NO_TAG = 'unset';
const COLORS = [
  { value: NO_COLOR, label: 'Sin color' },
  { value: 'yellow', label: 'Amarillo' },
  { value: 'blue', label: 'Azul' },
  { value: 'green', label: 'Verde' },
  { value: 'pink', label: 'Rosa' },
  { value: 'purple', label: 'Morado' },
];

const id = new URLSearchParams(location.search).get('id') ?? '';
let board: Board;

function clone(selector: string) {
  return find<HTMLTemplateElement>(selector).content.firstElementChild!.cloneNode(true) as HTMLElement;
}

function menu(selector: string, label: string, items: MenuItem[], actions: Record<string, () => unknown>) {
  const element = clone(selector) as Menu;
  element.setAttribute('label', label);
  element.items = items;
  element.addEventListener('ui-select', (event) => actions[(event as CustomEvent<{ value: string }>).detail.value]?.());
  return element;
}

/* ---------- Actions ---------- */

let lastRead = 0;

/** The moves still on their way to the API, one after another: their order matters */
let moving: Promise<unknown> = Promise.resolve();
let movesLeft = 0;
// Those still waiting would be lost on leaving the page: the browser asks first
const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** Drawing again would close a menu in use or drop the card being dragged */
async function nothingInUse() {
  while (columns.querySelector('dgonmej-ui-menu[open]') || columns.classList.contains('is-sorting')) await new Promise((resolve) => setTimeout(resolve, 100));
}

/** What has the focus inside the columns, as a selector that also finds it once drawn again */
function focused() {
  const element = document.activeElement;
  if (!element || !columns.contains(element)) return null;
  const card = element.closest<HTMLElement>('[data-id]');
  if (card) return `[data-id="${CSS.escape(card.dataset.id!)}"] ${element.matches('.options') ? '.options' : '.open'}`;
  const section = element.closest<HTMLElement>('.column')?.dataset.section;
  return section === undefined ? null : `[data-section="${CSS.escape(section)}"] .add`;
}

/** Reads the board again and leaves the focus on the given card or section, or where it was */
async function refresh(focusOn?: string) {
  const read = ++lastRead;
  await moving;
  const latest = await api<Board>(boardPath(id));
  await nothingInUse();
  // Another reading or a move has started since: what comes from it is newer
  if (read !== lastRead) return;
  board = latest;
  await draw(focusOn && `[data-id="${CSS.escape(focusOn)}"] :is(.open, .options)`);
}

/** Draws the board and leaves the focus on what is given, or where it was */
async function draw(focusOn?: string) {
  const selector = focusOn || focused();
  // The components draw their buttons a moment later: until then the board keeps its height, or the page would move
  columns.style.minHeight = `${columns.offsetHeight}px`;
  render();
  await Promise.all([...columns.querySelectorAll<Ui>('dgonmej-ui-button, dgonmej-ui-menu')].map((part) => part.updateComplete));
  columns.style.minHeight = '';
  const target = selector && document.querySelector<Ui>(selector);
  if (!target) return;
  // Where it was, without moving the page: they may be looking at something else by now
  // A card that the filter has just taken out of sight cannot have it
  if (target.closest('.is-out')) return find('#filter-clear').focus();
  target.focus({ preventScroll: !focusOn });
}

const filter = cardFilter(async () => {
  await draw();
  announcer.textContent = filter.said();
});

/** What is seen of a board. The addresses of the previews are others on every reading, so only whether there is one */
const seen = ({ name, layout, easyRead, sections }: Board) =>
  JSON.stringify({ name, layout, easyRead, sections }, (key, value) => (key === 'thumbnail' ? Boolean(value) : value));

const CATCH_UP_MS = 15_000;
let catchingUp = false;
/** Said that the board can no longer be read: only once, until it can */
let saidGone = false;
const dialogOpen = () => Boolean(document.querySelector('dialog[open], dgonmej-ui-dialog'));

/**
 * Brings what has changed in OneDrive itself (ML-03). It asks only for the version of the board,
 * and draws only if there is something new to see. Whatever is being done comes first: it waits for the next time.
 */
async function catchUp() {
  if (catchingUp || document.hidden || movesLeft > 0 || dialogOpen()) return;
  catchingUp = true;
  const read = lastRead;
  let changed = false;
  try {
    const { version } = await api<{ version: string }>(`${boardPath(id)}/version`);
    if (version === board.version) return;
    changed = true;
    const latest = await api<Board>(boardPath(id));
    saidGone = false;
    if (seen(latest) !== seen(board)) {
      await nothingInUse();
      if (read !== lastRead || dialogOpen()) return;
      board = latest;
      await draw();
      announcer.textContent = 'El tablero se ha actualizado';
    } else if (read === lastRead) board = latest;
  } catch (error) {
    // Without connection, or with an API that does not know versions, the board stays as it is until the next time
    if (saidGone || !changed || !(error instanceof ApiError) || error.status !== 404) return;
    saidGone = true;
    toast.show(error.message, { variant: 'danger' });
  } finally {
    catchingUp = false;
  }
}

/** After a change that did work: if reading the board fails, that is the only thing to tell */
async function refreshOrSay(focusOn?: string) {
  const end = working('Actualizando el tablero…');
  try {
    await refresh(focusOn);
  } catch (error) {
    failed(messageOf(error), canRetry(error) ? () => refreshOrSay(focusOn) : undefined);
  } finally {
    end();
  }
}

/**
 * A move is seen at once and then sent. When the last one has been answered the board is read again, which also
 * undoes on screen what the API has refused.
 */
async function move(apply: () => string, path: string, [method, body]: ['POST' | 'PATCH', unknown], retry: () => unknown, itemId?: string) {
  // The readings under way are from before
  lastRead++;
  forgetFailure();
  const end = working('Guardando…');
  const result = apply();
  if (movesLeft++ === 0) addEventListener('beforeunload', warn);
  const sent = moving.then(() => send(method, path, body));
  moving = sent.catch(() => {});
  draw(itemId && `[data-id="${CSS.escape(itemId)}"] .options`);
  try {
    await sent;
    announcer.textContent = result;
  } catch (error) {
    failed(messageOf(error), retry);
  } finally {
    end();
  }
  if (--movesLeft > 0) return;
  removeEventListener('beforeunload', warn);
  await refreshOrSay();
}

/** The card as it is now: it is another object after each reading */
const cardNow = (cardId: string) => board.sections.flatMap((section) => section.cards).find(({ id }) => id === cardId);

const titleOf = (section: Section) => section.name ?? LOOSE;
/** A note has no extension to take off: its name is how it starts */
const nameOf = (card: CardItem) => (card.text === undefined ? baseName(card.name) : card.name);

/** Puts a card before another one of a section, or at its end; from the menu, the focus stays on it */
function moveCard(card: CardItem, sectionId: string | null, before: string | null, keepFocus = true) {
  const apply = () => {
    const from = board.sections.find((section) => section.cards.includes(card))!;
    from.cards.splice(from.cards.indexOf(card), 1);
    let to = board.sections.find((section) => section.id === sectionId);
    if (!to) board.sections.unshift((to = { id: null, name: null, cards: [] }));
    const index = to.cards.findIndex(({ id }) => id === before);
    to.cards.splice(index === -1 ? to.cards.length : index, 0, card);
    // The loose files are only a column while there are any
    board.sections = board.sections.filter((section) => section.id !== null || section.cards.length > 0);
    return `«${nameOf(card)}», ${to.cards.indexOf(card) + 1} de ${to.cards.length} en «${titleOf(to)}»`;
  };
  const retry = () => {
    const current = cardNow(card.id);
    if (current) moveCard(current, sectionId, before, keepFocus);
  };
  return move(apply, `${cardPath(id, card.id)}/move`, ['POST', { sectionId, before }], retry, keepFocus ? card.id : undefined);
}

async function chooseSection(card: CardItem, places: { value: string; label: string }[]) {
  let place = '';
  const done = await ask({
    heading: `Mover «${nameOf(card)}»`,
    fields: [{ name: 'place', label: 'Sección', value: places[0]!.value, options: places }],
    action: 'Mover tarjeta',
    actionIcon: 'arrow-right-left',
    run: async (values) => {
      place = values.place!;
    },
  });
  // Drawn again meanwhile: the card is another object
  const current = board.sections.flatMap((section) => section.cards).find(({ id }) => id === card.id);
  if (done && current) await moveCard(current, place === LOOSE_VALUE ? null : place, null);
}

/** index: its place among the sections, without counting the loose files */
function moveSection(section: Section, index: number) {
  const apply = () => {
    const loose = board.sections.filter(({ id }) => id === null);
    const sections = board.sections.filter((other) => other.id !== null && other !== section);
    sections.splice(index, 0, section);
    board.sections = [...loose, ...sections];
    return `Sección «${titleOf(section)}», ${index + 1} de ${sections.length}`;
  };
  const retry = () => {
    const current = board.sections.find((other) => other.id === section.id);
    if (current) moveSection(current, index);
  };
  return move(apply, `${boardPath(id)}/sections/${encodeURIComponent(section.id!)}`, ['PATCH', { index }], retry, section.id!);
}

function upload(sectionId: string | null, files: Iterable<File>) {
  enqueue(id, sectionId, files, () => {
    // As with a note: what has just been added must be seen
    filter.clear();
    return refreshOrSay();
  });
}

function chooseFiles(sectionId: string | null) {
  picker.value = '';
  picker.onchange = () => upload(sectionId, [...(picker.files ?? [])]);
  picker.click();
}

/** A photo from the camera, uploaded like any file. All of them come with the same name: it gets its date and time */
function takePhoto(sectionId: string | null) {
  camera.value = '';
  camera.onchange = () => {
    const photo = camera.files?.[0];
    if (!photo) return;
    const two = (value: number) => String(value).padStart(2, '0');
    const now = new Date();
    const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
    const time = `${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
    const extension = /\.[a-z0-9]+$/i.exec(photo.name)?.[0].toLowerCase() ?? '.jpg';
    upload(sectionId, [new File([photo], `Foto ${day} ${time}${extension}`, { type: photo.type })]);
  };
  camera.click();
}

async function addAudio(sectionId: string | null) {
  const done = await recordAudio((file, onProgress, signal) => uploadFile(id, sectionId, file, onProgress, signal));
  if (!done) return;
  toast.show('Audio añadido', { variant: 'success' });
  filter.clear();
  await refreshOrSay();
}

const colorField = (color?: CardColor) => ({ name: 'color', label: 'Color', value: color ?? NO_COLOR, options: COLORS });
const colorOf = (value: string) => (value === NO_COLOR ? null : (value as CardColor));

/** The dialog to write a new note, or to change one */
function writeNote(heading: string, action: string, save: (note: { text: string; color: CardColor | null }) => Promise<void>, card?: CardItem) {
  return ask({
    heading,
    fields: [
      { name: 'text', label: 'Texto', multiline: true, maxlength: '2000', helper: '2000 letras como mucho.', value: card?.text },
      colorField(card?.color),
    ],
    action,
    run: ({ text, color }) => save({ text: text!, color: colorOf(color!) }),
  });
}

async function addNote(sectionId: string | null) {
  let created = '';
  const done = await writeNote('Escribir una nota', 'Añadir nota', async (note) => {
    created = (await send<{ id: string }>('POST', `${boardPath(id)}/notes`, { sectionId, ...note })).id;
  });
  if (!done) return;
  // A new card has no tags: with a filter on it would not be seen
  filter.clear();
  await refreshOrSay(created);
}

async function editNote(card: CardItem, path: string) {
  const save = async (note: { text: string; color: CardColor | null }) => {
    await send('PATCH', path, note);
  };
  if (await writeNote('Editar la nota', 'Guardar nota', save, card)) await refreshOrSay(card.id);
}

async function chooseColor(card: CardItem, path: string) {
  const done = await ask({
    heading: `Color de «${nameOf(card)}»`,
    fields: [colorField(card.color)],
    action: 'Guardar color',
    run: async ({ color }) => {
      await send('PATCH', path, { color: colorOf(color!) });
    },
  });
  if (done) await refreshOrSay(card.id);
}

async function changePictogram(name: string, current: number | undefined, path: string, itemId: string) {
  const done = await choosePictogram(name, current, async (pictogram) => {
    await send('PATCH', path, { pictogram });
  });
  if (done) await refreshOrSay(itemId);
}

const withProtocol = (url: string) => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);

async function addLink(sectionId: string | null) {
  let created = '';
  const done = await ask({
    heading: 'Pegar un enlace',
    description: 'Los vídeos de YouTube y Vimeo y los archivos públicos de Google Drive se ven en el tablero. Las demás webs se abren aparte.',
    fields: [
      { name: 'url', label: 'Dirección', type: 'url', placeholder: 'https://' },
      { name: 'name', label: 'Título de la tarjeta (opcional)', helper: 'Vacío, se pone el de la página.', optional: true },
    ],
    notice: ({ url }) =>
      isYouTubePage(withProtocol(url!))
        ? 'Esta página de YouTube no es un vídeo, así que se abrirá aparte. Para verlo en el tablero, abre el vídeo y copia su dirección.'
        : undefined,
    action: 'Añadir enlace',
    actionIcon: 'plus',
    run: async ({ url, name }) => {
      const address = withProtocol(url!);
      created = (await send<{ id: string }>('POST', `${boardPath(id)}/links`, { sectionId, name: name || undefined, url: address })).id;
    },
  });
  if (!done) return;
  filter.clear();
  await refreshOrSay(created);
}

/** School year, subject and support level: all optional, and only seen with an account */
async function editTags(card: CardItem, path: string) {
  const done = await ask({
    heading: `Curso, área y apoyo de «${nameOf(card)}»`,
    description: 'Para filtrar el tablero. Describe el material, nunca a un alumno o alumna. No se ve en el enlace secreto, al presentar ni al imprimir.',
    fields: TAG_LISTS.map(({ key, name, none, list }) => ({
      name: key,
      label: name,
      value: card[key] ?? NO_TAG,
      options: choices(list, { value: NO_TAG, label: none }),
    })),
    action: 'Guardar',
    run: async (values) => {
      const tags = TAG_LISTS.map(({ key }) => [key, values[key] === NO_TAG ? null : values[key]]);
      await send('PATCH', path, Object.fromEntries(tags));
    },
  });
  if (done) await refreshOrSay(card.id);
}

async function addSection() {
  let created = '';
  const done = await ask({
    heading: 'Nueva sección',
    fields: [{ name: 'name', label: 'Nombre' }],
    action: 'Crear sección',
    actionIcon: 'plus',
    run: async ({ name }) => {
      created = (await send<{ id: string }>('POST', `${boardPath(id)}/sections`, { name })).id;
    },
  });
  if (done) await refreshOrSay(created);
}

async function rename(heading: string, path: string, current: string, itemId?: string) {
  const done = await ask({
    heading,
    fields: [{ name: 'name', label: 'Nombre', value: current }],
    action: 'Guardar nombre',
    run: async ({ name }) => {
      await send('PATCH', path, { name });
    },
  });
  if (done) await refreshOrSay(itemId);
}

async function remove(heading: string, description: string, action: string, path: string, message: string) {
  const done = await ask({
    heading,
    description,
    action,
    danger: true,
    run: async () => {
      await send('DELETE', path);
    },
  });
  if (!done) return;
  toast.show(message, { variant: 'success' });
  await refreshOrSay();
  // What had the focus is gone
  nameEl.focus();
}

/** How the board is found in the list (ML-31); nothing of this is seen on the board itself */
async function editDetails() {
  const cover = coverForm(board, () => board.name);
  let chosen: Details = {};
  const done = await ask({
    heading: 'Portada, materia y curso',
    description: 'Para encontrar el tablero en «Tus tableros». No se ve en el enlace secreto.',
    fields: cover.fields,
    extra: cover.element,
    action: 'Guardar',
    run: async (values) => {
      chosen = cover.read(values);
      const { color = null, pictogram = null, subject = null, grade = null } = chosen;
      await send('PATCH', boardPath(id), { details: { color, pictogram, subject, grade } });
    },
  });
  if (!done) return;
  Object.assign(board, { color: undefined, pictogram: undefined, subject: undefined, grade: undefined }, chosen);
  toast.show('Portada, materia y curso guardados', { variant: 'success' });
}

let duplicating = false;

/** Says how the copy goes, above the board; it takes long, so nothing else has to wait for it */
async function duplicate() {
  if (duplicating) return;
  let copyId = '';
  const started = await ask({
    heading: 'Duplicar tablero',
    description: `Se creará «Copia de ${board.name}» con las mismas tarjetas, colores y orden. El original no cambia.`,
    action: 'Duplicar',
    actionIcon: 'copy',
    run: async () => {
      copyId = await startCopy(id);
    },
  });
  if (!started) return;
  duplicating = true;
  const notice = find('#copy-notice');
  notice.classList.remove('is-error');
  notice.replaceChildren(spinner(), 'Duplicando el tablero… Puede tardar un poco.');
  notice.hidden = false;
  const slow = setTimeout(() => notice.replaceChildren(spinner(), `Duplicando el tablero… ${SLOW}`), SLOW_MS);
  try {
    const copy = await copiedBoard(copyId);
    const link = document.createElement('a');
    link.href = `/tablero/?id=${encodeURIComponent(copy)}`;
    link.textContent = 'Abrir la copia';
    notice.replaceChildren('La copia ya está lista.', link);
  } catch (error) {
    // Asked again, the dialog opens: if it is left there, the notice does not stay without its button
    const again = retryButton(() => {
      notice.hidden = true;
      duplicate();
    });
    notice.replaceChildren(messageOf(error), ' ', again);
    notice.classList.add('is-error');
  } finally {
    clearTimeout(slow);
    duplicating = false;
  }
}

/* ---------- Drawing ---------- */

/** Each card keeps its pin and its tilt when it is moved */
const looks = new Map<string, number>();

/** What the menu of a card offers to move it, which depends on how the board is seen */
type Moves = { items: MenuItem[]; actions: Record<string, () => unknown> };

function columnMoves(card: CardItem, section: Section): Moves {
  const index = section.cards.indexOf(card);
  const places = [
    ...(section.id === null ? [] : [{ value: LOOSE_VALUE, label: LOOSE }]),
    ...board.sections.filter((other) => other.id && other !== section).map((other) => ({ value: other.id!, label: titleOf(other) })),
  ];
  return {
    items: [
      { value: 'up', label: 'Subir', disabled: index === 0 },
      { value: 'down', label: 'Bajar', disabled: index === section.cards.length - 1 },
      { value: 'move', label: 'Mover a…', disabled: places.length === 0 },
    ],
    actions: {
      up: () => moveCard(card, section.id, section.cards[index - 1]!.id),
      down: () => moveCard(card, section.id, section.cards[index + 2]?.id ?? null),
      move: () => chooseSection(card, places),
    },
  };
}

/* ---------- The wall ---------- */

const allCards = () => board.sections.flatMap((section) => section.cards);
const isWall = () => board.layout === 'wall';

/** Saves places on the wall, seen at once like any move */
function placeCards(cardId: string, places: Placed[], said: () => string): Promise<void> {
  const apply = () => {
    for (const { id: placed, x, y } of places) Object.assign(allCards().find((card) => card.id === placed) ?? {}, { x, y });
    return said();
  };
  return move(apply, `${boardPath(id)}/wall`, ['PATCH', { cards: places }], () => placeCards(cardId, places, said), cardId);
}

const inList = (card: CardItem) => () => {
  const list = inReadingOrder(allCards());
  return `«${nameOf(card)}», ${list.findIndex((other) => other.id === card.id) + 1} de ${list.length}`;
};

/** Side and up and down steps of a move from the menu */
const STEP_X = 125;
const STEP_Y = 80;

/** On a wide screen the card moves a step; in the list of a narrow one, it changes places with its neighbour */
function wallMoves(card: CardItem, list: CardItem[]): Moves {
  if (narrow.matches) {
    const index = list.indexOf(card);
    const swap = (other: number) => placeCards(card.id, swapped(allCards(), card.id, list[other]!.id), inList(card));
    return {
      items: [
        { value: 'up', label: 'Subir', disabled: index === 0 },
        { value: 'down', label: 'Bajar', disabled: index === list.length - 1 },
      ],
      actions: { up: () => swap(index - 1), down: () => swap(index + 1) },
    };
  }
  const step = (x: number, y: number, way: string) => () => {
    const from = currentPlaces(columns, allCards()).get(card.id)!;
    return putOnWall(card.id, { x: from.x + x, y: from.y + y }, `«${nameOf(card)}», movida ${way}`);
  };
  return {
    items: [
      { value: 'up', label: 'Mover arriba' },
      { value: 'down', label: 'Mover abajo' },
      { value: 'left', label: 'Mover a la izquierda' },
      { value: 'right', label: 'Mover a la derecha' },
    ],
    actions: {
      up: step(0, -STEP_Y, 'arriba'),
      down: step(0, STEP_Y, 'abajo'),
      left: step(-STEP_X, 0, 'a la izquierda'),
      right: step(STEP_X, 0, 'a la derecha'),
    },
  };
}

function putOnWall(cardId: string, place: Place, said: string) {
  return placeCards(cardId, withPlace(columns, allCards(), cardId, place), () => said);
}

/** A change of how the whole board is seen: one at a time */
let changing = false;

async function change(body: { layout: Layout } | { easyRead: boolean }, done: () => void) {
  if (changing) return;
  changing = true;
  forgetFailure();
  const end = working('Cambiando el tablero…');
  try {
    await moving;
    await send('PATCH', boardPath(id), body);
    await refresh();
    done();
  } catch (error) {
    failed(messageOf(error), () => change(body, done));
  } finally {
    changing = false;
    end();
  }
}

/** How each layout is offered in the menu and said once it is chosen */
const LAYOUTS: Record<Layout, { label: string; icon: string; said: string }> = {
  columns: { label: 'Ver en columnas', icon: 'list', said: 'El tablero se ve en columnas' },
  wall: { label: 'Ver como muro', icon: 'sliders', said: 'El tablero se ve como muro' },
  timeline: { label: 'Ver como línea de tiempo', icon: 'clock', said: 'El tablero se ve como línea de tiempo' },
};

const changeLayout = (layout: Layout) => change({ layout }, () => (announcer.textContent = LAYOUTS[layout].said));

const changeEasyRead = (easyRead: boolean) =>
  change({ easyRead }, () =>
    toast.show(easyRead ? 'Lectura fácil puesta: se ve en el enlace y al presentar' : 'Lectura fácil quitada', { variant: 'success' }),
  );

const contentUrl = (card: CardItem) => `/api${cardPath(id, card.id)}/content`;

/** The cards in the order they are read: column by column, or from top to bottom of the wall */
const presentBoard = () =>
  present(isWall() ? inReadingOrder(allCards()) : allCards(), { file: contentUrl, pictogram: pictogramUrl, easyRead: board.easyRead });

function cardElement(card: CardItem, moves: Moves) {
  const i = looks.get(card.id) ?? looks.size;
  looks.set(card.id, i);
  const note = card.text !== undefined;
  const { kind, what, viewer } = note ? { kind: 'note', what: '', viewer: undefined } : describe(card);
  const name = nameOf(card);
  const element = clone(`template[data-card="${kind}"]`);
  element.dataset.id = card.id;
  if (card.color) element.dataset.color = card.color;
  element.style.setProperty('--tilt', `${tilts[i % tilts.length]}deg`);
  element.querySelector('.pin circle')?.setAttribute('fill', `var(--ml-${pins[i % pins.length]})`);

  // What can be seen here opens here; the other links go to their page and the rest, to OneDrive
  // A note has nothing to open
  const link = element.querySelector<HTMLAnchorElement>('.open');
  const page = webAddress(card.link);
  const target = page ?? webAddress(card.webUrl);
  if (!link) {
    // Only its text, below
  } else if (viewer) {
    const button = document.createElement('button');
    button.type = 'button';
    // The attributes carry the scope of Card's styles
    for (const { name: key, value } of link.attributes) if (key === 'class' || key.startsWith('data-astro')) button.setAttribute(key, value);
    button.textContent = name;
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', async () => {
      await view(card, viewer, contentUrl(card));
      // Safari does not give the focus to a button when it is pressed, so the dialog cannot give it back; and the card
      // may have been drawn again meanwhile
      document.querySelector<HTMLElement>(`[data-id="${CSS.escape(card.id)}"] .open`)?.focus();
    });
    link.replaceWith(button);
  } else if (target) {
    link.textContent = name;
    link.href = target;
  } else link.replaceWith(name);
  const detail = element.querySelector('p')!;
  if (!note && page && !viewer) detail.append('Enlace a ', breakable(site(page)));
  else detail.textContent = note ? card.text! : page ? what : `${what}, ${size(card.size)}`;

  const thumb = element.querySelector<HTMLImageElement>('.thumb')!;
  if (card.thumbnail) {
    thumb.hidden = false;
    // Its address lasts a while: if it has expired, the card stays with its icon
    thumb.onerror = () => (thumb.hidden = true);
    thumb.dataset.loading = '';
    thumb.onload = () => delete thumb.dataset.loading;
    thumb.src = card.thumbnail;
  }

  if (card.pictogram) element.querySelector('.text')!.before(pictogramImage(pictogramUrl(card.pictogram)));
  const tags = tagList(card);
  if (tags) element.querySelector('.text')!.append(tags);
  element.classList.toggle('is-out', !filter.fits(card));
  // With cards out of sight, their order cannot be told: nothing is moved
  const moving = filter.active() ? moves.items.map((item) => ({ ...item, disabled: true })) : moves.items;

  const path = cardPath(id, card.id);
  element.querySelector('.tools')!.append(
    menu(
      '#options-tpl',
      `Opciones de «${name}»`,
      [
        ...(note
          ? [{ value: 'edit', label: 'Editar nota', icon: 'quote' }]
          : [
              { value: 'rename', label: 'Cambiar nombre', icon: 'italic' },
              { value: 'color', label: 'Color…', icon: 'circle-half' },
            ]),
        { value: 'pictogram', label: 'Pictograma…', icon: 'star' },
        { value: 'tags', label: 'Curso, área y apoyo…', icon: 'list' },
        { separator: true },
        // Without icons: dgonmej-ui has none for «up»
        ...moving,
        ...(card.webUrl ? [{ separator: true } as const, { value: 'open', label: 'Abrir en OneDrive', icon: 'external-link' }] : []),
        { separator: true },
        { value: 'delete', label: 'Borrar', icon: 'trash', destructive: true },
      ],
      {
        rename: () => rename('Cambiar nombre', path, name, card.id),
        edit: () => editNote(card, path),
        color: () => chooseColor(card, path),
        pictogram: () => changePictogram(name, card.pictogram, path, card.id),
        tags: () => editTags(card, path),
        ...moves.actions,
        open: () => window.open(card.webUrl, '_blank', 'noopener'),
        delete: () =>
          remove(
            `Borrar «${name}»`,
            note ? 'La nota se borra del todo: no se puede recuperar.' : 'Irá a la papelera de OneDrive, de donde se puede recuperar.',
            'Borrar tarjeta',
            path,
            'Tarjeta borrada',
          ),
      },
    ),
  );
  labelTrigger(element, `Opciones de «${name}»`);
  return element;
}

const labelTrigger = (parent: HTMLElement, label: string) => parent.querySelector('.options')!.setAttribute('label', label);

function sectionElement(section: Section, s: number) {
  const title = titleOf(section);
  const column = document.createElement('section');
  column.className = 'column';
  column.dataset.section = section.id ?? '';
  column.setAttribute('aria-label', title);

  const head = document.createElement('div');
  head.className = 'column-head';
  const label = clone(`template[data-label="${s % 3}"]`);
  label.style.setProperty('--tilt', `${s % 2 ? 1 : -1.2}deg`);
  label.querySelector('h2')!.textContent = title;
  if (section.pictogram) label.append(pictogramImage(pictogramUrl(section.pictogram)));
  head.append(label);
  if (section.id) {
    head.dataset.id = section.id;
    const named = board.sections.filter((other) => other.id);
    const index = named.indexOf(section);
    const path = `${boardPath(id)}/sections/${encodeURIComponent(section.id)}`;
    const holder = document.createElement('div');
    holder.className = 'column-options paper';
    holder.append(
      menu(
        '#section-menu-tpl',
        `Opciones de la sección «${title}»`,
        [
          { value: 'rename', label: 'Cambiar nombre', icon: 'italic' },
          { value: 'pictogram', label: 'Pictograma…', icon: 'star' },
          { separator: true },
          { value: 'before', label: 'Mover antes', disabled: index === 0 },
          { value: 'after', label: 'Mover después', disabled: index === named.length - 1 },
          { separator: true },
          { value: 'delete', label: 'Borrar sección', icon: 'trash', destructive: true, disabled: section.cards.length > 0 },
        ],
        {
          rename: () => rename('Cambiar nombre de la sección', path, title, section.id!),
          pictogram: () => changePictogram(title, section.pictogram, path, section.id!),
          before: () => moveSection(section, index - 1),
          after: () => moveSection(section, index + 1),
          delete: () => remove(`Borrar «${title}»`, 'La sección está vacía.', 'Borrar sección', path, 'Sección borrada'),
        },
      ),
    );
    labelTrigger(holder, `Opciones de la sección «${title}»`);
    head.append(holder);
  }
  column.append(head);
  const cards = document.createElement('div');
  cards.className = 'cards';
  cards.append(...section.cards.map((card) => cardElement(card, columnMoves(card, section))));
  column.append(cards);
  if (!filter.active()) sortables.push(sortable(cards));

  const add = menu('#add-tpl', `Añadir a «${title}»`, ADD_ITEMS, addActions(section.id));
  add.querySelector('button')!.setAttribute('aria-label', `Añadir a «${title}»`);
  column.append(add);
  acceptFiles(column, section.id);
  return column;
}

const ADD_ITEMS: MenuItem[] = [
  { value: 'note', label: 'Escribir nota', icon: 'quote' },
  { value: 'files', label: 'Subir archivos', icon: 'share' },
  { value: 'photo', label: 'Hacer foto', icon: 'eye' },
  { value: 'audio', label: 'Grabar audio', icon: 'mic' },
  { value: 'link', label: 'Pegar enlace', icon: 'link' },
];

const addActions = (sectionId: string | null) => ({
  note: () => addNote(sectionId),
  files: () => chooseFiles(sectionId),
  photo: () => takePhoto(sectionId),
  audio: () => addAudio(sectionId),
  link: () => addLink(sectionId),
});

let sortables: Sortable[] = [];

/** Cards are dragged by their handle, inside a column or to another one */
const sortable = (list: HTMLElement) =>
  Sortable.create(list, {
    group: 'cards',
    handle: '.handle',
    draggable: '.card',
    animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150,
    ghostClass: 'is-placeholder',
    fallbackClass: 'is-dragged',
    // The same with the mouse as with the finger, and apart from the files dragged from the computer
    forceFallback: true,
    fallbackTolerance: 4,
    // An empty column takes no room: around it also counts
    emptyInsertThreshold: 60,
    scrollSensitivity: 80,
    onStart: () => columns.classList.add('is-sorting'),
    onEnd: ({ item, from, to, oldIndex, newIndex }) => {
      columns.classList.remove('is-sorting');
      if (from === to && oldIndex === newIndex) return;
      const card = board.sections.flatMap((section) => section.cards).find(({ id }) => id === item.dataset.id)!;
      const next = item.nextElementSibling as HTMLElement | null;
      moveCard(card, to.closest<HTMLElement>('.column')!.dataset.section || null, next?.dataset.id ?? null, false);
    },
  });

/** Files dropped on a column from the computer */
function acceptFiles(column: HTMLElement, sectionId: string | null, when = () => true) {
  const hasFiles = (event: DragEvent) => when() && event.dataTransfer?.types.includes('Files');
  column.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    column.classList.add('is-target');
  });
  column.addEventListener('dragleave', (event) => {
    if (!column.contains(event.relatedTarget as Node | null)) column.classList.remove('is-target');
  });
  column.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    column.classList.remove('is-target');
    // Folders come as files without type nor size: they cannot be uploaded like this
    const items = [...event.dataTransfer!.items].filter((item) => !item.webkitGetAsEntry?.()?.isDirectory);
    upload(sectionId, items.map((item) => item.getAsFile()).filter((file) => file !== null));
  });
}

function render() {
  document.title = `${board.name} | Milaula`;
  nameEl.textContent = board.name;
  for (const old of sortables) old.destroy();
  sortables = [];
  resized.disconnect();
  filter.update(allCards());
  columns.classList.toggle('is-filtered', filter.active());
  const timeline = board.layout === 'timeline';
  columns.classList.toggle('is-wall', isWall());
  columns.classList.toggle('is-timeline', timeline);
  if (isWall()) {
    const list = inReadingOrder(allCards());
    const elements = list.map((card) => cardElement(card, wallMoves(card, list)));
    columns.replaceChildren(...elements);
    layOut(columns, allCards());
    // Cards get their height a moment later, and it changes with the width
    for (const element of elements) resized.observe(element);
  } else {
    columns.style.height = '';
    // Drawn again, it stays at the columns that were being looked at
    const { scrollLeft } = columns;
    columns.replaceChildren(...board.sections.map(sectionElement));
    columns.scrollLeft = scrollLeft;
    if (timeline) numberSteps(columns);
  }
  const empty = isWall() ? allCards().length === 0 : board.sections.length === 0;
  status.hidden = !empty;
  status.textContent = `Este tablero está vacío. Con «Añadir» puedes ${isWall() ? 'escribir una nota' : 'crear una sección'} o subir archivos.`;
  showCredits([...(isWall() ? [] : board.sections), ...allCards()].some(({ pictogram }) => pictogram));
  drawMenus?.();
}

const resized = new ResizeObserver(() => {
  if (isWall() && !columns.classList.contains('is-sorting')) layOut(columns, allCards());
});

/** The menus of the whole board, which offer different things in columns and on the wall */
let drawMenus: (() => void) | undefined;

/* ---------- Start ---------- */

const loaded = pageLoading('Cargando el tablero…');
try {
  showUser(await requireUser());
  if (!id) throw new ApiError('Falta el tablero que abrir.', 404);
  await refresh();
  loaded();
  const options = find('#board-options');
  const addMenu = menu('#board-add-tpl', 'Añadir al tablero', [], { section: addSection, ...addActions(null) });
  const optionsMenu = menu('#board-menu-tpl','Opciones del tablero', [], {
    rename: () => rename('Cambiar nombre del tablero', boardPath(id), board.name),
    details: editDetails,
    wall: () => changeLayout('wall'),
    columns: () => changeLayout('columns'),
    timeline: () => changeLayout('timeline'),
    easy: () => changeEasyRead(true),
    normal: () => changeEasyRead(false),
    duplicate,
    print: () => printBoard(id, board, () => toast.show('Alguna imagen no se ha podido cargar: se imprime sin ella.', { variant: 'danger' })),
    present: presentBoard,
    share: () => share(id),
    open: ()=> window.open(board.webUrl, '_blank', 'noopener'),
  });
  const presentButton = find('#board-present');
  presentButton.addEventListener('ui-click', presentBoard);
  find('#board-share').addEventListener('ui-click', () => share(id));
  drawMenus = () => {
    addMenu.items = [...(isWall() ? [] : [{ value: 'section', label: 'Nueva sección', icon: 'plus' }, { separator: true } as const]), ...ADD_ITEMS];
    const empty = allCards().length === 0;
    // Grouped by what one is after: see, share, change
    optionsMenu.items = [
      { value: 'present', label: 'Presentar', icon: 'play', disabled: empty },
      ...Object.entries(LAYOUTS)
        .filter(([layout]) => layout !== (board.layout ?? 'columns'))
        .map(([value, { label, icon }]) => ({ value, label, icon })),
      board.easyRead ? { value: 'normal', label: 'Quitar lectura fácil', icon: 'eye-off' } : { value: 'easy', label: 'Poner lectura fácil', icon: 'eye' },
      { separator: true },
      { value: 'share', label: 'Compartir…', icon: 'link' },
      { value: 'print', label: 'Imprimir o guardar en PDF', icon: 'list-ordered' },
      ...(board.webUrl ? [{ value: 'open', label: 'Abrir en OneDrive', icon: 'external-link' }] : []),
      { separator: true },
      { value: 'rename', label: 'Cambiar nombre', icon: 'italic' },
      { value: 'details', label: 'Portada, materia y curso…', icon: 'star' },
      { value: 'duplicate', label: 'Duplicar tablero', icon: 'plus' },
    ];
    presentButton.toggleAttribute('disabled', empty);
  };
  drawMenus();
  options.prepend(addMenu);
  options.append(optionsMenu);
  labelTrigger(options, 'Opciones del tablero');
  options.hidden = false;
  dragOnWall(columns, (cardId, place) => {
    const card = allCards().find((other) => other.id === cardId)!;
    putOnWall(cardId, place, `«${nameOf(card)}», colocada en el muro`);
  });
  // Files dropped anywhere on the wall go to the board itself
  acceptFiles(columns, null, isWall);
  narrow.addEventListener('change', async () => {
    await nothingInUse();
    await draw();
  });
  setInterval(catchUp, CATCH_UP_MS);
  // Back from OneDrive, or from another tab: at once
  document.addEventListener('visibilitychange', catchUp);
  printable(id, () => board);
  // A file dropped outside a column would replace the page
  for (const type of ['dragover', 'drop']) addEventListener(type, (event) => event.preventDefault());
} catch (error) {
  loaded();
  nameEl.textContent = 'No se ha podido abrir';
  status.textContent = messageOf(error);
  if (canRetry(error)) status.append(' ', retryButton(() => location.reload()));
  status.hidden = false;
  status.classList.add('is-error');
}
