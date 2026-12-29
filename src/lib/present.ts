/*
 * Presentation (ML-07): the cards of a board one by one, filling the screen. With the arrows (or a presentation remote),
 * the buttons or by swiping. The markup is in components/Presenter.astro.
 */
import type { CardItem } from './api.ts';
import { baseName, describe, site, webAddress } from './files.ts';
import { icon } from './icons.ts';
import { showFile } from './media.ts';
import { pictogramImage } from './pictograms.ts';

type Button = HTMLElement & { disabled: boolean };

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#presenter${id}`)!;
/** A finger has to travel this much sideways to turn the card */
const SWIPE = 60;

let cards: CardItem[] = [];
/** Where the file of a card and the image of a pictogram are asked for, and whether it is shown in easy reading */
type How = { file: (card: CardItem) => string; pictogram: (id: number) => string; easyRead?: boolean };
let how: How;
let index = 0;
let clean = () => {};

const say = (message: string) => {
  const status = element('-status');
  status.textContent = message;
  status.hidden = !message;
};

function link(text: string, href: string) {
  const anchor = document.createElement('a');
  anchor.className = 'slide-link';
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.append(icon('external-link'), text);
  return anchor;
}

/** The preview of a card, if it has one */
function cover(card: CardItem) {
  if (!card.thumbnail) return [];
  const image = new Image();
  image.alt = '';
  image.onerror = () => image.remove();
  image.src = card.thumbnail;
  return [image];
}

function show(next: number) {
  index = Math.min(Math.max(next, 0), cards.length - 1);
  const card = cards[index]!;
  const stage = element('-stage');
  // What had the focus goes away with its card: the stage takes it, to scroll with the keyboard
  const inside = stage.contains(document.activeElement);
  clean();
  clean = () => {};
  say('');
  stage.replaceChildren();
  if (inside) stage.focus();
  stage.scrollTop = 0;
  element('-count').textContent = `${index + 1} de ${cards.length}`;
  const focused = document.activeElement;
  element<Button>('-previous').disabled = index === 0;
  element<Button>('-next').disabled = index === cards.length - 1;
  // A button that is turned off loses the focus, and with it the arrows
  if ((focused as Button | null)?.disabled) stage.focus();

  const pictogram = card.pictogram && pictogramImage(how.pictogram(card.pictogram));
  if (card.text !== undefined) {
    const note = document.createElement('p');
    note.className = 'slide-note';
    if (card.color) note.dataset.color = card.color;
    note.textContent = card.text;
    if (pictogram) note.prepend(pictogram);
    stage.append(note);
    return;
  }

  const title = document.createElement('h2');
  title.textContent = baseName(card.name);
  if (pictogram) title.prepend(pictogram);
  stage.append(title);
  const { kind, viewer } = describe(card);
  const page = webAddress(card.link);
  // Office documents are only sent to Microsoft when their card is opened, not in passing
  if (viewer === 'embed') {
    // Nothing is asked of YouTube and the like until it is wanted, not in passing
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'slide-play';
    const words = document.createElement('span');
    words.className = 'with-icon';
    words.append(icon(kind === 'video' ? 'play' : 'eye'), kind === 'video' ? 'Ver el vídeo' : 'Ver el archivo');
    start.append(...cover(card), words);
    start.addEventListener('click', () => {
      start.remove();
      stage.focus();
      const away = link(`Abrir en ${site(page!)}`, page!);
      away.classList.add('is-small');
      clean = showFile(stage, card, viewer, '', say, () => say('No se puede ver aquí.'));
      stage.append(away);
    });
    stage.append(start);
  } else if (viewer && viewer !== 'office') {
    clean = showFile(stage, card, viewer, how.file(card), say, () => say('No se puede ver aquí.'));
  } else if (page) {
    stage.append(...cover(card), link(`Abrir ${site(page)}`, page));
  } else {
    stage.append(...cover(card), link('Abrir el archivo', webAddress(card.webUrl) ?? how.file(card)));
  }
}

function setUp(dialog: HTMLDialogElement) {
  if (dialog.dataset.ready) return;
  dialog.dataset.ready = 'yes';
  element('-close').addEventListener('ui-click', () => dialog.close());
  element('-previous').addEventListener('ui-click', () => show(index - 1));
  element('-next').addEventListener('ui-click', () => show(index + 1));
  dialog.addEventListener('close', () => {
    clean();
    clean = () => {};
    element('-stage').replaceChildren();
  });
  // On the document: Safari leaves the focus out of the dialog when a button is pressed
  document.addEventListener('keydown', (event) => {
    if (!dialog.open) return;
    // On a video or a sound the arrows go back and forth inside it
    if ((event.target as Element).matches('video, audio')) return;
    const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    show(index + step);
  });
  const stage = element('-stage');
  let from: { x: number; y: number } | undefined;
  stage.addEventListener('pointerdown', (event) => {
    const onMedia = (event.target as Element).matches('video, audio');
    from = event.pointerType === 'mouse' || onMedia ? undefined : { x: event.clientX, y: event.clientY };
  });
  stage.addEventListener('pointercancel', () => (from = undefined));
  stage.addEventListener('pointerup', (event) => {
    if (!from) return;
    const [x, y] = [event.clientX - from.x, event.clientY - from.y];
    from = undefined;
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 1.5) show(index + (x < 0 ? 1 : -1));
  });
}

export function present(list: CardItem[], options: How) {
  if (list.length === 0) return;
  const dialog = element<HTMLDialogElement>('');
  setUp(dialog);
  cards = list;
  how = options;
  dialog.classList.toggle('is-easy', Boolean(how.easyRead));
  dialog.showModal();
  show(0);
  element('-stage').focus();
}
