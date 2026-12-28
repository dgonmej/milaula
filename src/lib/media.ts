/* Puts a card's file inside an element: PDF, image, video or audio. Used by the viewer and by the presentation. */
import type { CardItem } from './api.ts';
import { baseName, type Viewer } from './files.ts';

/**
 * Returns what frees it all (and stops the sound). say('') once it is seen; failed() if the browser cannot show it.
 */
export function showFile(
  content: HTMLElement,
  card: CardItem,
  viewer: Viewer,
  url: string,
  say: (message: string) => void,
  failed: () => void,
): () => void {
  const name = baseName(card.name);
  say('Cargando…');

  if (viewer === 'pdf') {
    const leaving = new AbortController();
    let free = () => {};
    import('./pdf.ts')
      .then(({ showPdf }) => (leaving.signal.aborted ? () => {} : showPdf(url, content, leaving.signal)))
      .then(
        (done) => {
          free = done;
          if (!leaving.signal.aborted) say('');
        },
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
    image.onload = () => say('');
    // Formats this browser does not know (such as an iPhone's HEIC outside Safari): OneDrive's preview
    let tried = false;
    image.onerror = () => {
      if (!card.thumbnail || tried) {
        image.remove();
        return failed();
      }
      tried = true;
      image.src = card.thumbnail;
    };
    image.src = url;
    content.append(image);
    return () => {
      image.onload = image.onerror = null;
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
  media.onloadedmetadata = () => say('');
  media.onerror = failed;
  media.src = url;
  content.append(media);
  // Without this, it would go on downloading (and sounding) after closing
  return () => {
    media.onerror = null;
    media.pause();
    media.removeAttribute('src');
    media.load();
  };
}
