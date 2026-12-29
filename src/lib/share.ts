/*
 * The secret link of a board (ML-13): the dialog to make it, copy it, show its QR, change it and cancel it. The markup
 * is in components/Share.astro. The QR is drawn here, in the browser: the link is not sent to anyone.
 */
import qrcode from 'qrcode-generator';
import { api, boardPath, messageOf, send } from './api.ts';
import { ask } from './dialogs.ts';
import { busy, retryButton, waiting } from './loading.ts';

type Share = { shared: boolean; token: string | null };

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#share${id}`)!;

let path = '';

const say = (message: string) => (element('-status').textContent = message);

function paint({ shared, token }: Share) {
  element('-create').hidden = shared;
  element('-change').hidden = element('-cancel').hidden = !shared;
  element('-link').hidden = !token;
  const address = token ? `${location.origin}/ver/#${token}` : '';
  element<HTMLInputElement>('-address').value = address;
  const code = element('-qr');
  code.replaceChildren();
  if (token) {
    const qr = qrcode(0, 'M');
    qr.addData(address);
    qr.make();
    // Four squares of margin, which readers need
    code.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  }
  if (shared && !token) say('El enlace funciona, pero no se puede volver a ver. Cámbialo para tener uno nuevo.');
}

/** If someone else has made it meanwhile, the API gives that one */
async function create() {
  const release = busy(element('-create'));
  say('Creando el enlace…');
  const end = waiting('Creando el enlace…', say);
  try {
    const share = await send<Share>('POST', path);
    say('Enlace listo.');
    paint(share);
  } catch (error) {
    // The button itself tries again
    say(messageOf(error));
  } finally {
    end();
    release();
  }
}

/** Changing and cancelling leave without the board whoever has the link: it is asked first */
async function confirm(heading: string, description: string, action: string, run: () => Promise<Share>, done: string) {
  let share: Share | undefined;
  const accepted = await ask({
    heading,
    description,
    action,
    danger: true,
    run: async () => {
      share = await run();
    },
  });
  if (!accepted) return;
  say(done);
  paint(share!);
  element('-title').focus();
}

async function copy() {
  const field = element<HTMLInputElement>('-address');
  try {
    await navigator.clipboard.writeText(field.value);
    say('Enlace copiado.');
  } catch {
    field.select();
    say('No se ha podido copiar solo. El enlace está seleccionado: cópialo.');
  }
}

function setUp(dialog: HTMLDialogElement) {
  if (dialog.dataset.ready) return;
  dialog.dataset.ready = 'yes';
  element('-close').addEventListener('ui-click', () => dialog.close());
  element('-create').addEventListener('ui-click', create);
  element('-copy').addEventListener('ui-click', copy);
  element('-change').addEventListener('ui-click', () =>
    confirm(
      'Cambiar el enlace',
      'El enlace de ahora y su QR dejarán de funcionar. Tendrás que repartir el nuevo.',
      'Cambiar enlace',
      () => send<Share>('PUT', path),
      'Enlace cambiado.',
    ),
  );
  element('-cancel').addEventListener('ui-click', () =>
    confirm(
      'Anular el enlace',
      'Quien lo tenga dejará de ver el tablero.',
      'Anular enlace',
      async () => {
        await send('DELETE', path);
        return { shared: false, token: null };
      },
      'Enlace anulado.',
    ),
  );
}

export async function share(boardId: string) {
  const dialog = element<HTMLDialogElement>('');
  setUp(dialog);
  path = `${boardPath(boardId)}/share`;
  for (const id of ['-create', '-change', '-cancel', '-link']) element(id).hidden = true;
  dialog.showModal();
  await read();
}

/** Only the last reading counts: it may have been closed and opened again meanwhile */
let reading = 0;

async function read() {
  const mine = ++reading;
  element('-status').parentElement!.querySelector('.retry')?.remove();
  say('');
  const end = waiting('Cargando…', say);
  try {
    const state = await api<Share>(path);
    if (mine !== reading) return;
    say('');
    paint(state);
  } catch (error) {
    if (mine !== reading) return;
    say(messageOf(error));
    element('-status').after(
      retryButton(() => {
        element('-title').focus();
        read();
      }),
    );
  } finally {
    end();
  }
}
