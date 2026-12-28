/*
 * The wall (ML-10): free cards with a saved place. x goes from the left edge (0) to the right one (1000), so a place is
 * good for any width and nothing sticks out; y is in pixels. On narrow screens the wall is a list in reading order.
 */
import type { CardItem } from '../lib/api.ts';

export type Place = { x: number; y: number };
export type Placed = { id: string } & Place;

const MAX_X = 1000;
const MAX_Y = 100_000;
const GAP = 24;
/** For cards never placed, when there is nothing on screen to measure */
const ROW = 320;

export const narrow = matchMedia('(max-width: 47.99rem)');

const clamp = (value: number, max: number) => Math.round(Math.min(max, Math.max(0, value)));

/**
 * Where every card is: its saved place or, without one, below all the placed ones, in as many columns as fit. height
 * tells how tall a card is on screen.
 */
export function placesOf(cards: CardItem[], columns = 3, height: (id: string) => number = () => ROW - GAP) {
  const places = new Map<string, Place>();
  let start = 0;
  for (const card of cards) {
    if (card.x === undefined || card.y === undefined) continue;
    places.set(card.id, { x: card.x, y: card.y });
    start = Math.max(start, card.y + height(card.id) + GAP);
  }
  const bottoms = Array.from({ length: columns }, () => start);
  for (const card of cards) {
    if (places.has(card.id)) continue;
    const column = bottoms.indexOf(Math.min(...bottoms));
    const x = columns === 1 ? 0 : (column * MAX_X) / (columns - 1);
    places.set(card.id, { x: clamp(x, MAX_X), y: clamp(bottoms[column]!, MAX_Y) });
    bottoms[column]! += height(card.id) + GAP;
  }
  return places;
}

/** Reading order: from the top, and from left to right */
export function inReadingOrder(cards: CardItem[]) {
  const places = placesOf(cards);
  const at = (card: CardItem) => places.get(card.id)!;
  return [...cards].sort((a, b) => at(a).y - at(b).y || at(a).x - at(b).x);
}

const elementsOf = (wall: HTMLElement) => [...wall.querySelectorAll<HTMLElement>(':scope > .card')];

/** Where the cards are as they are seen now */
export function currentPlaces(wall: HTMLElement, cards: CardItem[]) {
  if (narrow.matches || !wall.firstElementChild) return placesOf(cards);
  const elements = new Map(elementsOf(wall).map((element) => [element.dataset.id!, element]));
  const width = elements.values().next().value?.offsetWidth || wall.clientWidth;
  const columns = Math.max(1, Math.floor((wall.clientWidth + GAP) / (width + GAP)));
  return placesOf(cards, columns, (id) => elements.get(id)?.offsetHeight ?? ROW - GAP);
}

/** Puts each card in its place and makes the wall as tall as they need */
export function layOut(wall: HTMLElement, cards: CardItem[]) {
  if (narrow.matches) {
    wall.style.height = '';
    return;
  }
  const places = currentPlaces(wall, cards);
  let bottom = 0;
  for (const element of elementsOf(wall)) {
    const place = places.get(element.dataset.id!)!;
    element.style.setProperty('--x', String(place.x));
    element.style.setProperty('--y', `${place.y}px`);
    bottom = Math.max(bottom, place.y + element.offsetHeight);
  }
  wall.style.height = `${bottom + GAP}px`;
}

/**
 * The places to save when a card is put somewhere: its own and those of the cards that had none, which would move
 * otherwise.
 */
export function withPlace(wall: HTMLElement, cards: CardItem[], id: string, place: Place): Placed[] {
  const places = currentPlaces(wall, cards);
  const moved = { x: clamp(place.x, MAX_X), y: clamp(place.y, MAX_Y) };
  const rest = cards.filter((card) => card.id !== id && card.x === undefined);
  return [{ id, ...moved }, ...rest.map((card) => ({ id: card.id, ...places.get(card.id)! }))];
}

/** How wide a card is on the wall, and the room its left edge has on a wide screen */
const CARD_WIDTH = 272;
const WIDE_ROOM = 928;

/** How many lines a text takes, going to the next one between words */
function linesOf(text: string, perLine: number) {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    lines++;
    let used = 0;
    for (const { length } of paragraph.split(' ')) {
      if (used > 0 && used + 1 + length > perLine) {
        lines++;
        used = 0;
      }
      used += (used > 0 ? 1 : 0) + length;
      // A word longer than the line is broken
      lines += Math.max(0, Math.ceil(used / perLine) - 1);
      used = used > perLine ? used % perLine : used;
    }
  }
  return lines;
}

/** About how tall a card is on the wall, for a screen where it cannot be measured. Rather too much than too little */
export function guessedHeight(card: CardItem) {
  // With a pictogram, it goes above and the text has the whole width
  const above = card.pictogram ? 112 : 0;
  if (card.text !== undefined) return 60 + above + linesOf(card.text, above ? 20 : 14) * 27;
  return 100 + above + (card.thumbnail ? 170 : 0) + linesOf(card.name, above ? 16 : 7) * 24;
}

/**
 * Two neighbours of the list change places: how a wall is put in order on narrow screens. Gives the places to save:
 * whatever would be covered on a wide screen goes further down, always in the order of the list.
 */
export function swapped(cards: CardItem[], id: string, other: string): Placed[] {
  const heights = new Map(cards.map((card) => [card.id, guessedHeight(card)]));
  const places = placesOf(cards, 2, (cardId) => heights.get(cardId)!);
  const [mine, theirs] = [places.get(id)!, places.get(other)!];
  places.set(id, theirs).set(other, mine);
  const list = inReadingOrder(cards);
  const [from, to] = [id, other].map((cardId) => list.findIndex((card) => card.id === cardId)) as [number, number];
  [list[from], list[to]] = [list[to]!, list[from]!];

  const settled: Placed[] = [];
  /** Only these make room: cards that someone left one over another stay so */
  const changed = new Set([id, other, ...cards.filter((card) => card.x === undefined).map((card) => card.id)]);
  for (const card of list) {
    const place = { id: card.id, ...places.get(card.id)! };
    const previous = settled.at(-1);
    if (previous && (place.y < previous.y || (place.y === previous.y && place.x <= previous.x))) {
      place.y = previous.y + (place.x > previous.x ? 0 : 1);
      changed.add(card.id);
    }
    const covered = () =>
      settled.find(
        (above) =>
          (changed.has(above.id) || changed.has(card.id)) &&
          (Math.abs(above.x - place.x) * WIDE_ROOM) / MAX_X < CARD_WIDTH &&
          place.y < above.y + heights.get(above.id)! + GAP &&
          above.y < place.y + heights.get(card.id)! + GAP,
      );
    for (let above = covered(); above; above = covered()) {
      place.y = above.y + heights.get(above.id)! + GAP;
      changed.add(card.id);
    }
    place.y = clamp(place.y, MAX_Y);
    settled.push(place);
  }
  return settled.filter((place) => changed.has(place.id));
}

/**
 * Cards are dragged by their handle, with the mouse or a finger. drop gets the place where one is left; while it is
 * being dragged the wall carries «is-sorting», so that nothing draws it again.
 */
export function dragOnWall(wall: HTMLElement, drop: (id: string, place: Place) => void) {
  wall.addEventListener('pointerdown', (down) => {
    const handle = (down.target as Element).closest<HTMLElement>('.handle');
    const card = handle?.closest<HTMLElement>('.card');
    if (!handle || !card || !wall.classList.contains('is-wall') || narrow.matches || down.button !== 0) return;
    down.preventDefault();
    handle.setPointerCapture(down.pointerId);
    const from = { left: card.offsetLeft, top: card.offsetTop };
    const room = Math.max(1, wall.clientWidth - card.offsetWidth);
    const scrolled = scrollY;
    let pointer = { x: down.clientX, y: down.clientY };
    let place: Place | undefined;

    const follow = () => {
      const left = Math.min(room, Math.max(0, from.left + pointer.x - down.clientX));
      const top = Math.max(0, from.top + pointer.y - down.clientY + scrollY - scrolled);
      place = { x: clamp((left / room) * MAX_X, MAX_X), y: clamp(top, MAX_Y) };
      card.style.setProperty('--x', String(place.x));
      card.style.setProperty('--y', `${place.y}px`);
      wall.style.height = `${Math.max(wall.offsetHeight, place.y + card.offsetHeight + GAP)}px`;
    };
    const move = (event: PointerEvent) => {
      // A click on the handle is not a move
      if (!place && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 4) return;
      pointer = { x: event.clientX, y: event.clientY };
      wall.classList.add('is-sorting');
      card.classList.add('is-dragged');
      follow();
      // Near an edge of the window, the page goes along
      const edge = 80;
      if (pointer.y < edge) scrollBy({ top: -16, behavior: 'instant' });
      else if (pointer.y > innerHeight - edge) scrollBy({ top: 16, behavior: 'instant' });
    };
    const scroll = () => place && follow();
    const end = (event: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      removeEventListener('scroll', scroll);
      wall.classList.remove('is-sorting');
      card.classList.remove('is-dragged');
      if (!place) return;
      if (event.type === 'pointerup') return drop(card.dataset.id!, place);
      // Interrupted: back where it was
      card.style.setProperty('--x', String(clamp((from.left / room) * MAX_X, MAX_X)));
      card.style.setProperty('--y', `${from.top}px`);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    addEventListener('scroll', scroll);
  });
}
