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
  type CardItem,
} from '../lib/api.ts';
import { ask } from '../lib/dialogs.ts';
import { baseName, describe, site, size, webAddress } from '../lib/files.ts';
import { enqueue } from '../lib/upload-queue.ts';
import { view } from '../lib/viewer.ts';

type Section = Board['sections'][number];
type MenuItem = { value: string; label: string; icon?: string; destructive?: boolean; disabled?: boolean } | { separator: true };
type Ui = HTMLElement & { updateComplete?: Promise<unknown> };
type Menu = HTMLElement & { items: MenuItem[] };
type Toast = HTMLElement & { show(message: string, options?: { variant?: string }): void };

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const nameEl = find('#board-name');
const status = find('#status');
const columns = find('#columns');
const picker = find<HTMLInputElement>('#picker');
const toast = find<Toast>('#toast');
const announcer = find('#announcer');
const pins = ['red', 'blue', 'green', 'yellow'];
const tilts = [-1, 1.2, 0.8, -1.4, 1, -0.6];
const LOOSE = 'Para empezar';
/** In the list of sections, where null cannot be a value */
const LOOSE_VALUE = 'loose';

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
  target.focus({ preventScroll: !focusOn });
}

/** After a change that did work: if reading the board fails, that is the only thing to tell */
async function refreshOrSay(focusOn?: string) {
  try {
    await refresh(focusOn);
  } catch (error) {
    toast.show(messageOf(error), { variant: 'danger' });
  }
}

/**
 * A move is seen at once and then sent. When the last one has been answered the board is read again, which also
 * undoes on screen what the API has refused.
 */
async function move(apply: () => string, path: string, [method, body]: ['POST' | 'PATCH', unknown], itemId?: string) {
  // The readings under way are from before
  lastRead++;
  const result = apply();
  if (movesLeft++ === 0) addEventListener('beforeunload', warn);
  const sent = moving.then(() => send(method, path, body));
  moving = sent.catch(() => {});
  draw(itemId && `[data-id="${CSS.escape(itemId)}"] .options`);
  try {
    await sent;
    announcer.textContent = result;
  } catch (error) {
    toast.show(messageOf(error), { variant: 'danger' });
  }
  if (--movesLeft > 0) return;
  removeEventListener('beforeunload', warn);
  await refreshOrSay();
}

const titleOf = (section: Section) => section.name ?? LOOSE;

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
    return `«${baseName(card.name)}», ${to.cards.indexOf(card) + 1} de ${to.cards.length} en «${titleOf(to)}»`;
  };
  return move(apply, `${cardPath(id, card.id)}/move`, ['POST', { sectionId, before }], keepFocus ? card.id : undefined);
}

async function chooseSection(card: CardItem, places: { value: string; label: string }[]) {
  let place = '';
  const done = await ask({
    heading: `Mover «${baseName(card.name)}»`,
    fields: [{ name: 'place', label: 'Sección', value: places[0]!.value, options: places }],
    action: 'Mover tarjeta',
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
  return move(apply, `${boardPath(id)}/sections/${encodeURIComponent(section.id!)}`, ['PATCH', { index }], section.id!);
}

function upload(sectionId: string | null, files: Iterable<File>) {
  enqueue(id, sectionId, files, () => refreshOrSay());
}

function chooseFiles(sectionId: string | null) {
  picker.value = '';
  picker.onchange = () => upload(sectionId, [...(picker.files ?? [])]);
  picker.click();
}

async function addLink(sectionId: string | null) {
  let created = '';
  const done = await ask({
    heading: 'Pegar un enlace',
    fields: [
      { name: 'url', label: 'Dirección', type: 'url', placeholder: 'https://' },
      { name: 'name', label: 'Título de la tarjeta' },
    ],
    action: 'Añadir enlace',
    run: async ({ url, name }) => {
      const address = /^[a-z][a-z0-9+.-]*:/i.test(url!) ? url : `https://${url}`;
      created = (await send<{ id: string }>('POST', `${boardPath(id)}/links`, { sectionId, name, url: address })).id;
    },
  });
  if (done) await refreshOrSay(created);
}

async function addSection() {
  let created = '';
  const done = await ask({
    heading: 'Nueva sección',
    fields: [{ name: 'name', label: 'Nombre' }],
    action: 'Crear sección',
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

/* ---------- Drawing ---------- */

/** Each card keeps its pin and its tilt when it is moved */
const looks = new Map<string, number>();

function cardElement(card: CardItem, section: Section) {
  const i = looks.get(card.id) ?? looks.size;
  looks.set(card.id, i);
  const index = section.cards.indexOf(card);
  const places = [
    ...(section.id === null ? [] : [{ value: LOOSE_VALUE, label: LOOSE }]),
    ...board.sections.filter((other) => other.id && other !== section).map((other) => ({ value: other.id!, label: titleOf(other) })),
  ];
  const { kind, what, viewer } = describe(card);
  const name = baseName(card.name);
  const element = clone(`template[data-card="${kind}"]`);
  element.dataset.id = card.id;
  element.style.setProperty('--tilt', `${tilts[i % tilts.length]}deg`);
  element.querySelector('.pin circle')?.setAttribute('fill', `var(--ml-${pins[i % pins.length]})`);

  // What can be seen here opens here; links go to their page and the rest, to OneDrive
  const link = element.querySelector<HTMLAnchorElement>('.open')!;
  const page = webAddress(card.link);
  const target = page ?? webAddress(card.webUrl);
  if (viewer) {
    const button = document.createElement('button');
    button.type = 'button';
    // The attributes carry the scope of Card's styles
    for (const { name: key, value } of link.attributes) if (key === 'class' || key.startsWith('data-astro')) button.setAttribute(key, value);
    button.textContent = name;
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', async () => {
      await view(id, card, viewer);
      // Safari does not give the focus to a button when it is pressed, so the dialog cannot give it back; and the card
      // may have been drawn again meanwhile
      document.querySelector<HTMLElement>(`[data-id="${CSS.escape(card.id)}"] .open`)?.focus();
    });
    link.replaceWith(button);
  } else if (target) {
    link.textContent = name;
    link.href = target;
  } else link.replaceWith(name);
  element.querySelector('p')!.textContent = page ? `Enlace a ${site(page)}` : `${what}, ${size(card.size)}`;

  const thumb = element.querySelector<HTMLImageElement>('.thumb')!;
  if (card.thumbnail) {
    thumb.hidden = false;
    // Its address lasts a while: if it has expired, the card stays with its icon
    thumb.onerror = () => (thumb.hidden = true);
    thumb.src = card.thumbnail;
  }

  const path = cardPath(id, card.id);
  element.querySelector('.tools')!.append(
    menu(
      '#options-tpl',
      `Opciones de «${name}»`,
      [
        { value: 'rename', label: 'Cambiar nombre' },
        { value: 'up', label: 'Subir', disabled: index === 0 },
        { value: 'down', label: 'Bajar', disabled: index === section.cards.length - 1 },
        { value: 'move', label: 'Mover a…', disabled: places.length === 0 },
        ...(card.webUrl ? [{ value: 'open', label: 'Abrir en OneDrive', icon: 'external-link' }] : []),
        { separator: true },
        { value: 'delete', label: 'Borrar', icon: 'trash', destructive: true },
      ],
      {
        rename: () => rename('Cambiar nombre', path, name, card.id),
        up: () => moveCard(card, section.id, section.cards[index - 1]!.id),
        down: () => moveCard(card, section.id, section.cards[index + 2]?.id ?? null),
        move: () => chooseSection(card, places),
        open: () => window.open(card.webUrl, '_blank', 'noopener'),
        delete: () =>
          remove(`Borrar «${name}»`, 'Irá a la papelera de OneDrive, de donde se puede recuperar.', 'Borrar tarjeta', path, 'Tarjeta borrada'),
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
        '#options-tpl',
        `Opciones de la sección «${title}»`,
        [
          { value: 'rename', label: 'Cambiar nombre' },
          { value: 'before', label: 'Mover antes', disabled: index === 0 },
          { value: 'after', label: 'Mover después', disabled: index === named.length - 1 },
          { separator: true },
          { value: 'delete', label: 'Borrar sección', icon: 'trash', destructive: true, disabled: section.cards.length > 0 },
        ],
        {
          rename: () => rename('Cambiar nombre de la sección', path, title, section.id!),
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
  cards.append(...section.cards.map((card) => cardElement(card, section)));
  column.append(cards);
  sortables.push(sortable(cards));

  const add = menu('#add-tpl', `Añadir a «${title}»`, ADD_ITEMS, {
    files: () => chooseFiles(section.id),
    link: () => addLink(section.id),
  });
  add.querySelector('button')!.setAttribute('aria-label', `Añadir a «${title}»`);
  column.append(add);
  acceptFiles(column, section.id);
  return column;
}

const ADD_ITEMS: MenuItem[] = [
  { value: 'files', label: 'Subir archivos' },
  { value: 'link', label: 'Pegar enlace', icon: 'link' },
];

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
function acceptFiles(column: HTMLElement, sectionId: string | null) {
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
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
  columns.replaceChildren(...board.sections.map(sectionElement));
  status.hidden = board.sections.length > 0;
  status.textContent = 'Este tablero está vacío. Con «Añadir» puedes crear una sección o subir archivos.';
}

/* ---------- Start ---------- */

try {
  showUser(await requireUser());
  if (!id) throw new ApiError('Falta el tablero que abrir.', 404);
  await refresh();
  const options = find('#board-options');
  options.append(
    menu('#board-add-tpl', 'Añadir al tablero', [{ value: 'section', label: 'Nueva sección', icon: 'plus' }, ...ADD_ITEMS], {
      section: addSection,
      files: () => chooseFiles(null),
      link: () => addLink(null),
    }),
    menu(
      '#options-tpl',
      'Opciones del tablero',
      [
        { value: 'rename', label: 'Cambiar nombre' },
        ...(board!.webUrl ? [{ value: 'open', label: 'Abrir en OneDrive', icon: 'external-link' }] : []),
      ],
      {
        rename: () => rename('Cambiar nombre del tablero', boardPath(id), board.name),
        open: () => window.open(board.webUrl, '_blank', 'noopener'),
      },
    ),
  );
  labelTrigger(options, 'Opciones del tablero');
  options.hidden = false;
  // A file dropped outside a column would replace the page
  for (const type of ['dragover', 'drop']) addEventListener(type, (event) => event.preventDefault());
} catch (error) {
  nameEl.textContent = 'No se ha podido abrir';
  status.textContent = messageOf(error);
  status.hidden = false;
  status.classList.add('is-error');
}
