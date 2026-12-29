/* Puts a card's file inside an element: PDF, image, video or audio. Used by the viewer and by the presentation. */
import type { CardItem } from './api.ts';
import { baseName, type Viewer } from './files.ts';
import { retryButton, spinner, waiting } from './loading.ts';

/**
 * Returns what frees it all (and stops the sound). say('') once it is seen; failed() if it cannot be, and then it can
 * be tried again.
 */
export function showFile(
  content: HTMLElement,
  card: CardItem,
  viewer: Viewer,
  url: string,
  say: (message: string) => void,
  failed: () => void,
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
    const release = put(content, card, viewer, url, seen, () => {
      end();
      mark.remove();
      release();
      failed();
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
function put(content: HTMLElement, card: CardItem, viewer: Viewer, url: string, seen: () => void, failed: () => void): () => void {
  const name = baseName(card.name);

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
  media.onerror = failed;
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
