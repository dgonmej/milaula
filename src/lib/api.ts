/*
 * Calls to milaula-api from the browser (same address: /api/...). The session travels in an httpOnly cookie.
 */

import type { Details, Tags } from './catalog.ts';

export type User ={ id: number; email: string; name: string; role: 'admin' | 'teacher' };

export type BoardSummary = { id: string; name: string; items: number; modified?: string } & Details;

export type CardItem = {
  id: string;
  name: string;
  size: number;
  mimeType?: string;
  modified?: string;
  webUrl?: string;
  /** Temporary address of a preview made by OneDrive; of a link, the image of its page, given by the API */
  thumbnail?: string;
  /** Only in links: where they go */
  link?: string;
  /** Only in notes, which have no file: what is written */
  text?: string;
  color?: CardColor;
  /** Its number in ARASAAC */
  pictogram?: number;
  /** Place on the wall, if it has been given one: x from 0 to 1000 across, y in pixels */
  x?: number;
  y?: number;
  /** School year, subject and support level (ML-18); never in the answer of the secret link */
} & Tags;

export type CardColor = 'yellow' | 'blue' | 'green' | 'pink' | 'purple';

export type Layout = 'columns' | 'wall' | 'timeline';

export type Board = {
  id: string;
  name: string;
  webUrl?: string;
  /** Changes with anything inside its folder in OneDrive; missing if the API does not know it yet */
  version?: string;
  /** Sections as columns, free cards on a wall, or numbered steps in the order of the columns */
  layout?: Layout;
  /** What the pupils see (the secret link and the presentation), bigger and plainer */
  easyRead?: boolean;
  sections: { id: string | null; name: string | null; pictogram?: number; cards: CardItem[] }[];
  /** Cover, subject and school year (ML-31); never in the answer of the secret link */
} & Details;

/** The API answered with an error; message is already in Spanish, for the user */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError('No hay conexión con Milaula. Comprueba internet y vuelve a intentarlo.', 0);
  }
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error ?? 'Algo ha fallado. Inténtalo de nuevo.', res.status);
  return data as T;
}

/** The message for the user, whatever went wrong */
export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Algo ha fallado. Inténtalo de nuevo.';

/** A request that changes something, with its data as JSON. It gets there even if the page is left meanwhile. */
export const send = <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  api<T>(path, { method, keepalive: true, body: body === undefined ? undefined : JSON.stringify(body) });

export const boardPath = (id: string) => `/boards/${encodeURIComponent(id)}`;
export const cardPath = (boardId: string, cardId: string) => `${boardPath(boardId)}/cards/${encodeURIComponent(cardId)}`;

/**
 * Only addresses of this site, so «volver» cannot send anyone elsewhere. Parsed as the browser does (it drops tabs
 * and newlines and reads «\\» as «/», so «/\t/ejemplo.com» would be another site) and kept only if same origin.
 */
export function safeReturn(value: string | null) {
  const fallback = '/tableros/';
  if (!value || !value.startsWith('/')) return fallback;
  try {
    const url = new URL(value, location.origin);
    if (url.origin !== location.origin || url.pathname.startsWith('//')) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/** The session user, or off to the sign-in page (coming back here afterwards) */
export async function requireUser(): Promise<User> {
  try {
    return await api<User>('/auth/me');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      const back = location.pathname + location.search;
      location.replace(`/entrar/?volver=${encodeURIComponent(back)}`);
      return new Promise(() => {});
    }
    throw error;
  }
}

export async function signOut() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } finally {
    location.assign('/entrar/');
  }
}

/** Shows the signed-in user in the header (UserBar) */
export function showUser(user: User) {
  const bar = document.querySelector<HTMLElement>('[data-user-bar]');
  const name = document.querySelector<HTMLElement>('[data-user-name]');
  if (!bar || !name) return;
  name.textContent = user.name;
  bar.hidden = false;
}
