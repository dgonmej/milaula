/* Shows a card's file in the Viewer dialog. */
import type { CardItem } from './api.ts';
import { embedOf } from './embeds.ts';
import { icon } from './icons.ts';
import { baseName, webAddress, type Viewer } from './files.ts';
import { showFile } from './media.ts';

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

/** url: where the file is asked for. Resolves when the dialog closes */
export function view(card: CardItem, viewer: Viewer, url: string) {
  const dialog = element<HTMLDialogElement>('');
  const content = element('-content');
  const status = element('-status');
  const open = element<HTMLAnchorElement>('-open');
  setUp(dialog);

  const say = (message: string) => {
    status.textContent = message;
    status.hidden = !message;
  };

  element('-title').textContent = baseName(card.name);
  // A video from elsewhere may not let itself be seen here: there is always a way to its page
  const embed = viewer === 'embed' ? embedOf(card.link) : undefined;
  const elsewhere = embed ? webAddress(card.link) : card.webUrl;
  const place = embed?.service ?? 'OneDrive';
  open.hidden = !elsewhere;
  open.replaceChildren(icon('external-link'), `Abrir en ${place}`);
  if (elsewhere) open.href = elsewhere;
  dialog.showModal();
  // The arrows scroll the pages from the start
  content.focus();
  const closed = new Promise<void>((resolve) => dialog.addEventListener('close', () => resolve(), { once: true }));
  clean = showFile(content, card, viewer, url, say, (reason) => {
    const message = reason ?? 'No se puede ver aquí.';
    say(elsewhere ? `${message} Prueba a abrirlo en ${place}.` : message);
    // With the secret link there is no OneDrive to go to: the file can still be taken home
    if (viewer !== 'office' || card.webUrl) return;
    open.replaceChildren(icon('download'), 'Descargar el archivo');
    open.href = url;
    open.hidden = false;
  });
  return closed;
}
