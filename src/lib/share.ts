/*
 * The secret link of a board (ML-13): the dialog to make it, copy it, show its QR, change it and cancel it. The markup
 * is in components/Share.astro. The QR is drawn here, in the browser: the link is not sent to anyone.
 */
import qrcode from 'qrcode-generator';
import { api, boardPath, messageOf, send } from './api.ts';
import { ask } from './dialogs.ts';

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
  const button = element<HTMLElement & { disabled: boolean }>('-create');
  button.disabled = true;
  say('Creando el enlace…');
  try {
    const share = await send<Share>('POST', path);
    say('Enlace listo.');
    paint(share);
  } catch (error) {
    say(messageOf(error));
  } finally {
    button.disabled = false;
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
  say('Cargando…');
  dialog.showModal();
  try {
    const state = await api<Share>(path);
    say('');
    paint(state);
  } catch (error) {
    say(messageOf(error));
  }
}
