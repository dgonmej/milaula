/* Shows a card's file in the Viewer dialog. */
import type { CardItem } from './api.ts';
import { baseName, type Viewer } from './files.ts';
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
  open.hidden = !card.webUrl;
  open.textContent = 'Abrir en OneDrive';
  if (card.webUrl) open.href = card.webUrl;
  dialog.showModal();
  // The arrows scroll the pages from the start
  content.focus();
  const closed = new Promise<void>((resolve) => dialog.addEventListener('close', () => resolve(), { once: true }));
  clean = showFile(content, card, viewer, url, say, (reason) => {
    const message = reason ?? 'No se puede ver aquí.';
    say(card.webUrl ? `${message} Prueba a abrirlo en OneDrive.` : message);
    // With the secret link there is no OneDrive to go to: the file can still be taken home
    if (viewer !== 'office' || card.webUrl) return;
    open.textContent = 'Descargar el archivo';
    open.href = url;
    open.hidden = false;
  });
  return closed;
}
