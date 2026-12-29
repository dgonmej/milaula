/* The queue of uploads and its panel (Uploads.astro): one file after another, each with its progress. */
import { messageOf } from './api.ts';
import { icon } from './icons.ts';
import { retryButton } from './loading.ts';
import { uploadFile } from './upload.ts';

type Progress = HTMLElement & { value: number; label: string };

const panel = () => document.querySelector<HTMLElement>('#uploads')!;
let queue: Promise<void> = Promise.resolve();
let waiting = 0;

// Leaving the page cuts the uploads: the browser asks first
const warn = (event: BeforeUnloadEvent) => event.preventDefault();

/** Adds files to the queue; onChange runs after each one, also if it failed: it may have arrived all the same */
export function enqueue(boardId: string, sectionId: string | null, files: Iterable<File>, onChange: () => Promise<void>) {
  for (const file of files) {
    const template = document.querySelector<HTMLTemplateElement>('#upload-tpl')!;
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const progress = row.querySelector<Progress>('dgonmej-ui-progress')!;
    const stop = row.querySelector<HTMLElement>('.stop')!;
    const problem = row.querySelector<HTMLElement>('.problem')!;
    const cancelling = new AbortController();
    const remove = () => {
      row.remove();
      panel().hidden = !panel().querySelector('li');
    };
    const name = row.querySelector<HTMLElement>('.name')!;
    name.textContent = file.name;
    progress.setAttribute('label', file.name);
    stop.addEventListener('ui-click', () => {
      cancelling.abort();
      remove();
    });
    panel().querySelector('ul')!.append(row);
    panel().hidden = false;
    if (waiting++ === 0) addEventListener('beforeunload', warn);

    queue = queue.then(async () => {
      try {
        cancelling.signal.throwIfAborted();
        await uploadFile(boardId, sectionId, file, (done) => (progress.value = Math.round(done * 100)), cancelling.signal);
        remove();
      } catch (error) {
        if (cancelling.signal.aborted) return;
        progress.remove();
        name.hidden = false;
        problem.textContent = messageOf(error);
        problem.hidden = false;
        stop.replaceChildren(icon('x'), 'Quitar');
        problem.after(
          retryButton(() => {
            remove();
            enqueue(boardId, sectionId, [file], onChange);
          }),
        );
      } finally {
        if (--waiting === 0) removeEventListener('beforeunload', warn);
      }
      await onChange();
    });
  }
}
