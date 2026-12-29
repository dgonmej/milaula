/*
 * Waiting (ML-29). Nothing is said of what takes under 300 ms, so the short waits do not flicker; after that it is seen
 * and told to screen readers; after 8 s, that it is taking long; and what fails can be tried again.
 */
import { ApiError } from './api.ts';
import { icon } from './icons.ts';

export const SHOW_MS = 300;
export const SLOW_MS = 8000;
export const SLOW = 'Está tardando más de lo normal…';

/** Calls show() if the wait is not short, with the text to say then and later. Returns what ends it */
export function waiting(text: string, show: (message: string) => void) {
  const timers = [setTimeout(() => show(text), SHOW_MS), setTimeout(() => show(SLOW), SLOW_MS)];
  return () => timers.forEach(clearTimeout);
}

/** Trying again may work: without connection or with the server failing, not with what is not there */
export const canRetry = (error: unknown) => !(error instanceof ApiError) || error.status === 0 || error.status === 429 || error.status >= 500;

export function spinner() {
  const element = document.createElement('span');
  element.className = 'spinner';
  element.setAttribute('aria-hidden', 'true');
  return element;
}

export function retryButton(run: () => unknown) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'retry';
  button.append(icon('rotate-cw'), 'Reintentar');
  button.addEventListener('click', () => {
    button.remove();
    run();
  });
  return button;
}

/** A button while it does its thing: it cannot be pressed again, and soon shows that it is at it */
export function busy(button: HTMLElement) {
  const mark = spinner();
  button.setAttribute('disabled', '');
  button.setAttribute('aria-busy', 'true');
  button.prepend(mark);
  return () => {
    mark.remove();
    button.removeAttribute('disabled');
    button.removeAttribute('aria-busy');
  };
}

/** The first load of a page, with its skeleton (components/Skeleton.astro). Returns what takes it all away */
export function pageLoading(text: string) {
  const holder = document.querySelector<HTMLElement>('#loading')!;
  const status = holder.querySelector<HTMLElement>('[role="status"]')!;
  const end = waiting(text, (message) => {
    status.textContent = message;
    // Taking long is for everyone to read, not only to hear
    status.classList.toggle('sr-only', message !== SLOW);
  });
  return () => {
    end();
    holder.remove();
  };
}

/* ---------- What has no button of its own to say it: a notice over the page ---------- */

const under = new Set<symbol>();

function notice(kind: 'working' | 'failed') {
  let element = document.querySelector<HTMLElement>(`.notice.is-${kind}`);
  if (!element) {
    element = document.createElement('div');
    element.className = `notice is-${kind}`;
    element.setAttribute('role', kind === 'failed' ? 'alert' : 'status');
    document.body.append(element);
  }
  return element;
}

/** Says that something is being done. Returns what says it has finished */
export function working(text: string) {
  const mine = Symbol();
  under.add(mine);
  const end = waiting(text, (message) => {
    const paper = document.createElement('p');
    paper.className = 'paper';
    paper.append(spinner(), message);
    notice('working').replaceChildren(paper);
  });
  // There from the start, or screen readers would not hear what is put in it later
  notice('working');
  return () => {
    end();
    under.delete(mine);
    if (under.size === 0) document.querySelector('.notice.is-working')?.remove();
  };
}

export const forgetFailure = () => document.querySelector('.notice.is-failed')?.remove();

/** What has not worked, with a way to try it again; it stays until that or until it is closed */
export function failed(message: string, retry?: () => unknown) {
  const paper = document.createElement('p');
  paper.className = 'paper';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'retry';
  close.append(icon('x'), 'Cerrar');
  close.addEventListener('click', forgetFailure);
  paper.append(message);
  if (retry)
    paper.append(
      retryButton(() => {
        forgetFailure();
        retry();
      }),
    );
  paper.append(close);
  notice('failed').replaceChildren(paper);
}
