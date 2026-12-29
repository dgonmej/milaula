/*
 * Pictograms of ARASAAC (ML-06): how they are drawn beside a title, and the dialog to choose one, whose markup is in
 * components/Pictograms.astro. Everything goes through the API: nobody's browser connects to ARASAAC.
 */
import { api, ApiError, messageOf } from './api.ts';
import { busy, canRetry, retryButton, waiting } from './loading.ts';

type Found = { id: number; name: string };
type Field = HTMLElement & { value: string };
type Button = HTMLElement & { disabled: boolean };

export const pictogramUrl = (id: number) => `/api/pictograms/${id}`;

/** It goes with a title that already says it, so it has no text of its own. If it does not load, it goes away */
export function pictogramImage(src: string) {
  const image = new Image();
  image.className = 'pictogram';
  image.alt = '';
  image.onerror = () => image.remove();
  image.src = src;
  return image;
}

/** Who made them, wherever any is seen: their licence asks for it */
export const showCredits = (used: boolean) => (document.querySelector<HTMLElement>('#pictogram-credits')!.hidden = !used);

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#pictograms${id}`)!;
const say = (message: string) => (element('-status').textContent = message);

type Save = (pictogram: number | null) => Promise<void>;
/** One use of the dialog: it may be closed, and opened for something else, while it is still saving */
type Use = { save: Save; saving?: Promise<void>; done: boolean };
let use: Use;
/** To leave out the answers of a search when there is a newer one, or another dialog */
let search = 0;

function choose(pictogram: number | null) {
  const mine = use;
  if (mine.saving) return;
  say('Guardando…');
  element('-found').querySelector('.again')?.remove();
  element('-found').setAttribute('aria-busy', 'true');
  const end = waiting('Guardando…', (message) => mine === use && say(message));
  mine.saving = mine.save(pictogram).then(
    () => {
      end();
      mine.done = true;
      if (mine === use) element<HTMLDialogElement>('').close();
    },
    (error) => {
      end();
      mine.saving = undefined;
      if (mine !== use) return;
      element('-found').removeAttribute('aria-busy');
      say(messageOf(error));
      offerAgain(() => choose(pictogram));
    },
  );
}

/** «Reintentar», at the end of the list */
function offerAgain(run: () => unknown) {
  const item = document.createElement('li');
  item.className = 'again';
  item.append(
    retryButton(() => {
      item.remove();
      element('-title').focus();
      run();
    }),
  );
  element('-found').append(item);
}

/** What is being searched, not to ask for it twice */
let searching: string | undefined;

async function look() {
  const query = element<Field>('-query').value.trim();
  const list = element('-found');
  if (query && query === searching) return;
  const mine = ++search;
  searching = undefined;
  list.replaceChildren();
  list.removeAttribute('aria-busy');
  if (!query) return say('Escribe qué buscas.');
  searching = query;
  say('Buscando…');
  // Room for what is coming, seen only if it takes a while
  list.append(
    ...Array.from({ length: 4 }, () => {
      const item = document.createElement('li');
      item.className = 'coming shimmer';
      item.setAttribute('aria-hidden', 'true');
      return item;
    }),
  );
  const release = busy(element('-search'));
  const end = waiting('Buscando…', (message) => mine === search && say(message));
  try {
    const { pictograms } = await api<{ pictograms: Found[] }>(`/pictograms?q=${encodeURIComponent(query)}`);
    if (mine !== search) return;
    list.replaceChildren(
      ...pictograms.map(({ id, name }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.append(pictogramImage(pictogramUrl(id)), name);
        button.addEventListener('click', () => choose(id));
        const item = document.createElement('li');
        item.append(button);
        return item;
      }),
    );
    if (pictograms.length === 0) say('No hay ninguno. Prueba con una sola palabra.');
    else say(pictograms.length === 1 ? 'Hay 1 pictograma. Púlsalo para ponerlo.' : `Hay ${pictograms.length} pictogramas. Pulsa uno para ponerlo.`);
  } catch (error) {
    if (mine !== search) return;
    list.replaceChildren();
    say(error instanceof ApiError && error.status === 404 ? 'Los pictogramas todavía no están disponibles.' : messageOf(error));
    if (canRetry(error)) offerAgain(look);
  } finally {
    end();
    release();
    if (mine === search) searching = undefined;
  }
}

function setUp(dialog: HTMLDialogElement) {
  if (dialog.dataset.ready) return;
  dialog.dataset.ready = 'yes';
  element('-search').addEventListener('ui-click', look);
  element('-query').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    look();
  });
  element('-remove').addEventListener('ui-click', () => choose(null));
  element('-close').addEventListener('ui-click', () => dialog.close());
}

/** Resolves when the dialog closes: true if one has been put or taken away. current: the one there is */
export function choosePictogram(name: string, current: number | undefined, save: Save, query = name) {
  const dialog = element<HTMLDialogElement>('');
  setUp(dialog);
  const mine: Use = { save, done: false };
  use = mine;
  search++;
  searching = undefined;
  element('-found').removeAttribute('aria-busy');
  element('-title').textContent = `Pictograma de «${name}»`;
  element<Button>('-remove').hidden = current === undefined;
  element('-found').replaceChildren();
  // Its first words, to be changed: it is not searched alone, as a title may say more than what should go to ARASAAC
  element<Field>('-query').value = query.split(/\s+/).slice(0, 5).join(' ').slice(0, 60);
  say('Escribe una palabra y pulsa «Buscar».');
  return new Promise<boolean>((resolve) => {
    dialog.addEventListener('close', async () => {
      await mine.saving;
      resolve(mine.done);
    }, { once: true });
    dialog.showModal();
    element('-title').focus();
  });
}
