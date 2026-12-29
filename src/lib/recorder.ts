/*
 * The dialog to record an audio (ML-15), whose markup is in components/Recorder.astro: record, listen, give it a title
 * and add it. It is uploaded from here, and not from the queue, because the recording exists nowhere else: if the
 * upload fails, it is still here to try again.
 */
import { messageOf } from './api.ts';
import { icon } from './icons.ts';
import { busy, waiting } from './loading.ts';
import { canRecord, closeMicrophone, openMicrophone, startRecording } from './recording.ts';

type Button = HTMLElement & { disabled: boolean };
type Field = HTMLElement & { value: string; error?: string };
type Save = (file: File, onProgress: (done: number) => void, signal: AbortSignal) => Promise<void>;
/** opening: waiting for the microphone. preparing: what has been recorded, being made a file */
type Phase = 'ready' | 'opening' | 'recording' | 'preparing' | 'recorded' | 'saving';

const MAX_MS = 5 * 60_000;

const element = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#recorder${id}`)!;
const say = (message: string) => (element('-status').textContent = message);
const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** Resolves when the dialog closes: true if the audio has been added */
export function recordAudio(save: Save) {
  const dialog = element<HTMLDialogElement>('');
  const start = element<Button>('-start');
  const stop = element<Button>('-stop');
  const again = element<Button>('-again');
  const add = element<Button>('-add');
  const close = element<Button>('-close');
  const time = element('-time');
  const title = element<Field>('-name');
  const player = element<HTMLAudioElement>('-player');
  /** Takes away every listener when the dialog closes */
  const closing = new AbortController();
  const { signal } = closing;

  let phase: Phase = 'ready';
  let sound: Blob | undefined;
  let done = false;
  let finish = () => {};
  let uploading = new AbortController();

  function show(next: Phase) {
    phase = next;
    const idle = phase === 'ready' || phase === 'opening';
    start.hidden = !idle;
    start.disabled = phase === 'opening';
    stop.hidden = phase !== 'recording';
    time.hidden = phase !== 'recording';
    element('-result').hidden = phase !== 'recorded' && phase !== 'saving';
    again.hidden = add.hidden = element('-result').hidden;
    again.disabled = add.disabled = phase === 'saving';
    const nothing = idle && !sound;
    const discards = !nothing && phase !== 'saving';
    close.replaceChildren(icon(discards ? 'trash-2' : 'x'), nothing ? 'Cerrar' : discards ? 'Descartar' : 'Cancelar');
    if (nothing) removeEventListener('beforeunload', warn);
    else addEventListener('beforeunload', warn);
  }

  async function record() {
    if (phase !== 'ready' && phase !== 'recorded') return;
    player.pause();
    show('opening');
    say('Esperando al micrófono…');
    let stream: MediaStream | undefined;
    let ticking: ReturnType<typeof setInterval> | undefined;
    let awake: WakeLockSentinel | undefined;
    try {
      stream = await openMicrophone();
      if (signal.aborted) return;
      const recording = startRecording(stream);
      finish = recording.stop;
      const began = performance.now();
      const tick = () => {
        const passed = performance.now() - began;
        time.textContent = `${clock(Math.min(passed, MAX_MS))} de ${clock(MAX_MS)}`;
        if (passed >= MAX_MS) end();
      };
      ticking = setInterval(tick, 200);
      tick();
      show('recording');
      say('Grabando…');
      stop.focus();
      // A phone that turns its screen off would cut it
      navigator.wakeLock?.request('screen').then(
        (lock) => {
          if (phase === 'recording' && !signal.aborted) awake = lock;
          else lock.release();
        },
        () => {},
      );
      const recorded = await recording.sound;
      if (signal.aborted) return;
      sound = recorded;
      if (player.src) URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(sound);
      show('recorded');
      say('Escúchalo y ponle un título.');
      element('-title').focus();
    } catch (error) {
      if (signal.aborted) return;
      // What there was before is still there
      show(sound ? 'recorded' : 'ready');
      say(messageOf(error));
    } finally {
      clearInterval(ticking);
      finish = () => {};
      if (stream) closeMicrophone(stream);
      awake?.release().catch(() => {});
    }
  }

  function end() {
    if (phase !== 'recording') return;
    show('preparing');
    say('Preparando el audio…');
    finish();
  }

  async function submit() {
    if (phase !== 'recorded' || !sound) return;
    const name = title.value.trim();
    if (!name) {
      title.error = 'Escribe un título.';
      title.focus();
      return;
    }
    player.pause();
    show('saving');
    say('Subiendo…');
    uploading = new AbortController();
    const extension = sound.type === 'audio/wav' ? 'wav' : 'm4a';
    const release = busy(add);
    // Said only if nothing has moved yet: the percentage says more
    let moved = false;
    const end = waiting('Subiendo…', (message) => !moved && say(message));
    try {
      const file = new File([sound], `${name}.${extension}`, { type: sound.type });
      const progress = (part: number) => {
        moved ||= part > 0;
        say(`Subiendo… ${Math.round(part * 100)} %`);
      };
      await save(file, progress, uploading.signal);
      release();
      done = true;
      dialog.close();
    } catch (error) {
      release();
      if (signal.aborted) return;
      show('recorded');
      say(uploading.signal.aborted ? 'Subida cancelada. El audio sigue aquí.' : messageOf(error));
    } finally {
      end();
    }
  }

  start.addEventListener('ui-click', record, { signal });
  again.addEventListener('ui-click', record, { signal });
  stop.addEventListener('ui-click', end, { signal });
  add.addEventListener('ui-click', submit, { signal });
  // While it is uploading it only stops that: the recording is kept
  close.addEventListener('ui-click', () => (phase === 'saving' ? uploading.abort() : dialog.close()), { signal });
  title.addEventListener('ui-input', () => (title.error = ''), { signal });
  title.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submit();
  }, { signal });
  // Escape is easy to press by mistake, and a recording cannot be got back
  const keep = (event: Event) => {
    if ((phase === 'ready' || phase === 'opening') && !sound) return;
    event.preventDefault();
    if (phase !== 'saving') say('Si no lo quieres, pulsa «Descartar».');
  };
  dialog.addEventListener('cancel', keep, { signal });
  // Chrome only lets «cancel» stop the first ones: the key itself, always
  document.addEventListener('keydown', (event) => event.key === 'Escape' && keep(event), { signal, capture: true });

  title.value = '';
  title.error = '';
  show('ready');
  start.disabled = !canRecord();
  say(canRecord() ? 'Puedes grabar hasta 5 minutos.' : 'Este navegador no puede grabar audio.');
  return new Promise<boolean>((resolve) => {
    dialog.addEventListener('close', () => {
      closing.abort();
      uploading.abort();
      finish();
      removeEventListener('beforeunload', warn);
      player.pause();
      if (player.src) URL.revokeObjectURL(player.src);
      player.removeAttribute('src');
      resolve(done);
    }, { once: true });
    dialog.showModal();
    element('-title').focus();
  });
}
