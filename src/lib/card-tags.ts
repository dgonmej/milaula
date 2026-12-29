/*
 * School year, subject and support level of the cards (ML-18), and the filter of the board by them. Only for whoever
 * has an account: the secret link gets none of this from the API, and neither presenting nor printing shows it.
 * The markup of the filter is in pages/tablero.astro.
 */
import { GRADES, SUBJECTS, SUPPORT, type Tags } from './catalog.ts';

export const TAG_LISTS = [
  { key: 'grade', name: 'Curso', none: 'Sin curso', list: GRADES as Record<string, string> },
  { key: 'subject', name: 'Área', none: 'Sin área', list: SUBJECTS as Record<string, string> },
  { key: 'support', name: 'Nivel de apoyo', none: 'Sin indicar', list: SUPPORT as Record<string, string> },
] as const;

/** What a card carries, as a small list; nothing if it has nothing */
export function tagList(card: Tags) {
  const words = TAG_LISTS.flatMap(({ key, list }) => (card[key] ? [list[card[key]]!] : []));
  if (words.length === 0) return null;
  const element = document.createElement('ul');
  element.className = 'card-tags';
  element.setAttribute('role', 'list');
  element.append(...words.map((word) => Object.assign(document.createElement('li'), { textContent: word })));
  return element;
}

/**
 * The filter: several values of the same list add up, and the lists narrow each other down. It only offers what some
 * card has. changed() is called when something is ticked or taken away.
 */
export function cardFilter(changed: () => void) {
  const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  const panel = find('#card-filter');
  const details = find<HTMLDetailsElement>('#card-filter details');
  const groups = find('#filter-groups');
  const notice = find('#filter-notice');
  const count = find('#filter-count');
  const chosen = new Map<string, Set<string>>(TAG_LISTS.map(({ key }) => [key, new Set()]));
  let offered = '';

  const active = () => [...chosen.values()].some((values) => values.size > 0);
  const fits = (card: Tags) =>
    TAG_LISTS.every(({ key }) => {
      const values = chosen.get(key)!;
      return values.size === 0 || values.has(card[key] ?? '');
    });

  function clear() {
    for (const values of chosen.values()) values.clear();
    for (const box of groups.querySelectorAll('input')) box.checked = false;
  }

  groups.addEventListener('change', (event) => {
    const box = event.target as HTMLInputElement;
    const values = chosen.get(box.name)!;
    if (box.checked) values.add(box.value);
    else values.delete(box.value);
    changed();
  });
  find('#filter-clear').addEventListener('click', () => {
    clear();
    changed();
    details.querySelector('summary')!.focus();
  });

  /** Brings the options and the notice up to date with the cards of the board */
  function update(cards: Tags[]) {
    const lists = TAG_LISTS.map(({ key, name, list }) => ({
      key,
      name,
      values: Object.entries(list).filter(([value]) => cards.some((card) => card[key] === value)),
    }));
    // What no card has any more cannot stay ticked, out of sight
    for (const { key, values } of lists) {
      for (const value of chosen.get(key)!) if (!values.some(([other]) => other === value)) chosen.get(key)!.delete(value);
    }
    // Made again only when the options change, or the focus would be lost
    const key = JSON.stringify(lists);
    if (key !== offered) {
      offered = key;
      groups.replaceChildren(
        ...lists
          .filter(({ values }) => values.length > 0)
          .map(({ key, name, values }) => {
            const group = document.createElement('fieldset');
            group.append(Object.assign(document.createElement('legend'), { textContent: name }));
            for (const [value, label] of values) {
              const option = document.createElement('label');
              const box = Object.assign(document.createElement('input'), { type: 'checkbox', name: key, value });
              box.checked = chosen.get(key)!.has(value);
              option.append(box, label);
              group.append(option);
            }
            return group;
          }),
      );
    }
    panel.hidden = lists.every(({ values }) => values.length === 0);
    notice.hidden = !active();
    const shown = cards.filter(fits).length;
    count.textContent = `Se ven ${shown} de ${cards.length} tarjetas.`;
  }

  return { active, fits, clear, update, said: () => (active() ? count.textContent! : 'Filtro quitado: se ven todas las tarjetas') };
}
