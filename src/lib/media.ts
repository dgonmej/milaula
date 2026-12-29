/*
 * Puts a card's file inside an element: PDF, image, video, audio, Office document or a video from elsewhere. Used by the viewer and by the
 * presentation.
 */
import { api, messageOf, type CardItem } from './api.ts';
import { embedOf } from './embeds.ts';
import { baseName, type Viewer } from './files.ts';
import { canRetry, retryButton, spinner, waiting } from './loading.ts';

/** A frame does not say that it has failed: after this long, it has */
const FRAME_MS = 30_000;

/**
 * Returns what frees it all (and stops the sound). say('') once it is seen; failed() if it cannot be, with the reason
 * if it is known, and then it can be tried again unless it would be the same.
 */
export function showFile(
  content: HTMLElement,
  card: CardItem,
  viewer: Viewer,
  url: string,
  say: (message: string) => void,
  failed: (reason?: string) => void,
): () => void {
  let free = () => {};
  const start = () => {
    const mark = spinner();
    mark.classList.add('is-large');
    content.append(mark);
    say('');
    const end = waiting('Cargando…', say);
    const seen = () => {
      end();
      mark.remove();
      say('');
    };
    const release = put(content, card, viewer, url, seen, (reason, retry = true) => {
      end();
      mark.remove();
      release();
      failed(reason);
      free = () => {};
      if (!retry) return;
      const again = retryButton(() => {
        content.focus();
        start();
      });
      content.append(again);
      free = () => again.remove();
    });
    free = () => {
      end();
      mark.remove();
      release();
    };
  };
  start();
  return () => free();
}

/** One try. Returns what takes away what it has put */
function put(
  content: HTMLElement,
  card: CardItem,
  viewer: Viewer,
  url: string,
  seen: () => void,
  failed: (reason?: string, retry?: boolean) => void,
): () => void {
  const name = baseName(card.name);

  if (viewer === 'office') {
    const leaving = new AbortController();
    const notice = document.createElement('p');
    notice.className = 'office-notice';
    notice.textContent = 'Este documento se muestra con el visor de Microsoft.';
    const frame = document.createElement('iframe');
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The API gives the viewer's address, with a pass for this file only
    api<{ src: string }>(url.replace(/^\/api/, '').replace(/content$/, 'viewer'), { signal: leaving.signal }).then(
      ({ src }) => {
        if (leaving.signal.aborted) return;
        frame.title = name;
        frame.referrerPolicy = 'no-referrer';
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
        frame.onload = () => {
          clearTimeout(timer);
          seen();
        };
        timer = setTimeout(failed, FRAME_MS);
        frame.src = src;
        content.append(notice, frame);
      },
      (error) => !leaving.signal.aborted && failed(messageOf(error), canRetry(error)),
    );
    return () => {
      leaving.abort();
      clearTimeout(timer);
      frame.onload = null;
      notice.remove();
      frame.remove();
    };
  }

  if (viewer === 'embed') {
    const embed = embedOf(card.link)!;
    const frame = document.createElement('iframe');
    frame.className = `embed is-${embed.kind}`;
    frame.title = name;
    frame.allow = 'fullscreen; encrypted-media; picture-in-picture';
    // YouTube wants to know which site it is on; it is told no more than that
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    const timer = setTimeout(failed, FRAME_MS);
    frame.onload = () => {
      clearTimeout(timer);
      seen();
    };
    frame.src = embed.src;
    content.append(frame);
    return () => {
      clearTimeout(timer);
      frame.onload = null;
      frame.remove();
    };
  }

  if (viewer === 'pdf') {
    const leaving = new AbortController();
    let free = () => {};
    import('./pdf.ts')
      .then(({ showPdf }) => (leaving.signal.aborted ? () => {} : showPdf(url, content, leaving.signal, seen)))
      .then(
        (done) => (free = done),
        (error) => error?.name !== 'AbortError' && !leaving.signal.aborted && failed(),
      );
    return () => {
      leaving.abort();
      free();
    };
  }

  if (viewer === 'image') {
    const image = new Image();
    image.alt = name;
    image.onload = seen;
    // Formats this browser does not know (such as an iPhone's HEIC outside Safari): OneDrive's preview
    let tried = false;
    image.onerror = () => {
      if (!card.thumbnail || tried) return failed();
      tried = true;
      image.src = card.thumbnail;
    };
    image.src = url;
    content.append(image);
    return () => {
      image.onload = image.onerror = null;
      image.remove();
    };
  }

  const media = document.createElement(viewer);
  media.controls = true;
  media.preload = 'metadata';
  media.setAttribute('aria-label', name);
  if (media instanceof HTMLVideoElement) {
    media.playsInline = true;
    if (card.thumbnail) media.poster = card.thumbnail;
  }
  media.onloadedmetadata = seen;
  media.onerror = () => failed();
  media.src = url;
  content.append(media);
  // Without this, it would go on downloading (and sounding) after closing
  return () => {
    media.onerror = null;
    media.pause();
    media.removeAttribute('src');
    media.load();
    media.remove();
  };
}
