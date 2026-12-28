/*
 * Uploads a file straight from the browser to OneDrive, in pieces, to the temporary address the API prepares. The
 * files never go through Milaula's server. If a piece fails, it asks OneDrive where it was left and goes on.
 */
import { ApiError, boardPath, send } from './api.ts';

const TRIES = 5;
const LOST = 'Se ha cortado la subida. Si el archivo no está en el tablero, vuelve a subirlo.';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** XMLHttpRequest and not fetch, because only it tells how much has been sent */
function put(url: string, piece: Blob, range: string, onSent: (bytes: number) => void, signal: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open('PUT', url);
    request.setRequestHeader('Content-Range', range);
    request.upload.onprogress = (event) => onSent(event.loaded);
    request.onload = () => resolve(request.status);
    request.onerror = () => resolve(0);
    request.onabort = () => reject(new DOMException('Cancelada', 'AbortError'));
    request.onloadend = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort);
    request.send(piece);
  });
}

/** The byte OneDrive expects next, or null if it does not know (or the upload no longer exists) */
async function nextByte(url: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const { nextExpectedRanges } = (await res.json()) as { nextExpectedRanges?: string[] };
    const start = Number.parseInt(nextExpectedRanges?.[0] ?? '', 10);
    return Number.isNaN(start) ? null : start;
  } catch {
    return null;
  }
}

/** onProgress gets a number from 0 to 1. Cancelling with the signal throws an AbortError. */
export async function uploadFile(
  boardId: string,
  sectionId: string | null,
  file: File,
  onProgress: (done: number) => void,
  signal: AbortSignal,
) {
  const { uploadUrl, chunkBytes } = await send<{ uploadUrl: string; chunkBytes: number }>(
    'POST',
    `${boardPath(boardId)}/uploads`,
    { sectionId, name: file.name, size: file.size },
  );
  try {
    let start = 0;
    let failures = 0;
    while (start < file.size) {
      signal.throwIfAborted();
      const end = Math.min(start + chunkBytes, file.size);
      const from = start;
      const status = await put(
        uploadUrl,
        file.slice(start, end),
        `bytes ${start}-${end - 1}/${file.size}`,
        (sent) => onProgress(Math.min((from + sent) / file.size, 1)),
        signal,
      );
      if (status === 200 || status === 201) return;
      if (status === 202) {
        start = end;
        failures = 0;
        continue;
      }
      if (status === 507) throw new ApiError('No queda sitio en OneDrive.', 507);
      if (++failures === TRIES) throw new ApiError(LOST, status);
      await wait(500 * 2 ** failures);
      start = (await nextByte(uploadUrl)) ?? start;
    }
    // Everything sent and OneDrive has not said it has the file
    throw new ApiError(LOST, 0);
  } catch (error) {
    // Nothing left half way in OneDrive; if this fails, the address expires on its own
    fetch(uploadUrl, { method: 'DELETE' }).catch(() => {});
    throw error;
  }
}
