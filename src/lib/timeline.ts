/*
 * The timeline (ML-14): the sections are the stages and the cards, numbered steps joined by a line, in the order of the
 * columns. It is the same drawing as in columns, so it is reordered the same way; styles/board.css does the rest.
 */

/** Numbers the cards as they are on screen, from the first section to the last */
export function numberSteps(container: HTMLElement) {
  container.querySelectorAll<HTMLElement>('.card').forEach((card, i) => {
    const step = document.createElement('span');
    step.className = 'step';
    const said = document.createElement('span');
    said.className = 'sr-only';
    said.textContent = 'Paso ';
    step.append(said, String(i + 1));
    card.prepend(step);
  });
}
