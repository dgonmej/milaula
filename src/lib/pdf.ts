/*
 * Draws a PDF, page by page as they come into view. Loaded only when a PDF is opened. The «legacy» build, because
 * school tablets are not always up to date.
 */
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
// With ?worker, a .js file: servers do not always know that .mjs is JavaScript, and then the browser refuses it
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Returns a function that frees everything; seen() once the first page is drawn */
export async function showPdf(url: string, container: HTMLElement, signal: AbortSignal, seen: () => void) {
  // Downloaded in one go: the address redirects to OneDrive, and pieces would ask the API for it every time
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`PDF: ${res.status}`);
  const task = getDocument({
    data: new Uint8Array(await res.arrayBuffer()),
    wasmUrl: '/pdfjs/wasm/',
    cMapUrl: '/pdfjs/cmaps/',
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });
  const pdf = await task.promise;
  const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  // Closed meanwhile: nothing is waited for from here on, so this is the last check
  if (signal.aborted) {
    task.destroy();
    signal.throwIfAborted();
  }

  /** The pages in view and, of each canvas, the drawing under way: pdf.js refuses two at once on the same one */
  const inView = new Set<HTMLCanvasElement>();
  const drawings = new Map<HTMLCanvasElement, { cancel(): void }>();

  const draw = async (canvas: HTMLCanvasElement) => {
    const page = await pdf.getPage(Number(canvas.dataset.page));
    if (!inView.has(canvas)) return;
    const natural = page.getViewport({ scale: 1 });
    canvas.style.aspectRatio = `${natural.width} / ${natural.height}`;
    // Sharp on dense screens, without going over what a tablet can hold
    const width = Math.min(canvas.clientWidth * Math.min(devicePixelRatio, 2), 2400);
    const viewport = page.getViewport({ scale: width / natural.width });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const drawing = page.render({ canvas, viewport });
    drawings.set(canvas, drawing);
    await drawing.promise;
    canvas.dataset.ready = 'yes';
    if (!signal.aborted) seen();
  };
  const busy = new Set<HTMLCanvasElement>();
  /** Leaves the canvas as it should be, drawn or empty, one step after another */
  const update = async (canvas: HTMLCanvasElement) => {
    if (busy.has(canvas)) return;
    busy.add(canvas);
    while (inView.has(canvas) !== (canvas.dataset.drawn === 'yes')) {
      if (inView.has(canvas)) {
        canvas.dataset.drawn = 'yes';
        // Cancelled on leaving the view, or a damaged page: that one stays white and the rest go on
        await draw(canvas).catch((error) => {
          if (error?.name === 'RenderingCancelledException' || signal.aborted) return;
          // A damaged page is not waited for
          canvas.dataset.ready = 'yes';
          seen();
        });
        drawings.delete(canvas);
      } else {
        // Far away: its memory is given back (it keeps its place)
        delete canvas.dataset.drawn;
        delete canvas.dataset.ready;
        canvas.width = canvas.height = 0;
      }
    }
    busy.delete(canvas);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const canvas = target as HTMLCanvasElement;
        if (isIntersecting) inView.add(canvas);
        else {
          inView.delete(canvas);
          drawings.get(canvas)?.cancel();
        }
        update(canvas);
      }
    },
    { root: container, rootMargin: '150% 0px' },
  );
  for (let number = 1; number <= pdf.numPages; number++) {
    const canvas = document.createElement('canvas');
    canvas.dataset.page = String(number);
    canvas.style.aspectRatio = `${first.width} / ${first.height}`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Página ${number} de ${pdf.numPages}`);
    container.append(canvas);
    observer.observe(canvas);
  }
  return () => {
    observer.disconnect();
    inView.clear();
    task.destroy();
  };
}
