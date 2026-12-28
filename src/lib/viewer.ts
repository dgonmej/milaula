/* Shows a card's file in the Viewer dialog. */
import { cardPath, type CardItem } from './api.ts';
import { baseName, type Viewer } from './files.ts';

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#viewer${id}`)!;

let clean = () => {};

function setUp(dialog: HTMLDialogElement) {
  if (dialog.dataset.ready) return;
  dialog.dataset.ready = 'yes';
  element('-close').addEventListener('ui-click', () => dialog.close());
  // Outside the sheet; the backdrop's clicks also arrive as the dialog's
  dialog.addEventListener('click', (event) => event.target === dialog && dialog.close());
  dialog.addEventListener('close', () => {
    clean();
    clean = () => {};
    element('-content').replaceChildren();
  });
}

async function openPdf(url: string, content: HTMLElement) {
  const leaving = new AbortController();
  let free = () => {};
  clean = () => {
    leaving.abort();
    free();
  };
  const { showPdf } = await import('./pdf.ts');
  free = await showPdf(url, content, leaving.signal);
}

/** Resolves when the dialog closes */
export function view(boardId: string, card: CardItem, viewer: Viewer) {
  const dialog = element<HTMLDialogElement>('');
  const content = element('-content');
  const status = element('-status');
  const open = element<HTMLAnchorElement>('-open');
  const url = `/api${cardPath(boardId, card.id)}/content`;
  const name = baseName(card.name);
  setUp(dialog);

  const say = (message: string) => {
    status.textContent = message;
    status.hidden = !message;
  };
  const fail = () => say('No se puede ver aquí. Prueba a abrirlo en OneDrive.');

  element('-title').textContent = name;
  open.hidden = !card.webUrl;
  if (card.webUrl) open.href = card.webUrl;
  say('Cargando…');
  dialog.showModal();
  // The arrows scroll the pages from the start
  content.focus();
  const closed = new Promise<void>((resolve) => dialog.addEventListener('close', () => resolve(), { once: true }));

  if (viewer === 'pdf') {
    openPdf(url, content).then(() => say(''), (error) => error?.name !== 'AbortError' && fail());
    return closed;
  }

  if (viewer === 'image') {
    const image = new Image();
    image.alt = name;
    image.onload = () => say('');
    // Formats this browser does not know (such as an iPhone's HEIC outside Safari): OneDrive's preview
    let tried = false;
    image.onerror = () => {
      if (!card.thumbnail || tried) {
        image.remove();
        return fail();
      }
      tried = true;
      image.src = card.thumbnail;
    };
    image.src = url;
    content.append(image);
    clean = () => {
      image.onload = image.onerror = null;
    };
    return closed;
  }

  const media = document.createElement(viewer);
  media.controls = true;
  media.preload = 'metadata';
  media.setAttribute('aria-label', name);
  if (media instanceof HTMLVideoElement) {
    media.playsInline = true;
    if (card.thumbnail) media.poster = card.thumbnail;
  }
  media.onloadedmetadata = () => say('');
  media.onerror = fail;
  media.src = url;
  content.append(media);
  // Without this, it would go on downloading (and sounding) after closing
  clean = () => {
    media.onerror = null;
    media.pause();
    media.removeAttribute('src');
    media.load();
  };
  return closed;
}
