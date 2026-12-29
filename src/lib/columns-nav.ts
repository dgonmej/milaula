/* The two buttons that go from column to column (components/ColumnsNav.astro), for the board and its secret link. */

export function columnsNav(strip: HTMLElement) {
  const nav = document.querySelector<HTMLElement>('#columns-nav')!;
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button')];

  const paint = () => {
    const room = strip.scrollWidth - strip.clientWidth;
    nav.hidden = !strip.querySelector(':scope > .column') || room <= 1;
    // aria-disabled and not disabled, which would take the focus away on getting to the end
    for (const button of buttons) {
      const atEnd = button.dataset.step === '1' ? strip.scrollLeft >= room - 1 : strip.scrollLeft <= 1;
      button.setAttribute('aria-disabled', String(atEnd));
    }
  };

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const [first, second] = strip.querySelectorAll<HTMLElement>(':scope > .column');
      if (!first || !second || button.getAttribute('aria-disabled') === 'true') return;
      const step = second.offsetLeft - first.offsetLeft;
      // As many as are seen whole, and at least one
      const many = Math.max(1, Math.floor(strip.clientWidth / step) - 1);
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      strip.scrollBy({ left: Number(button.dataset.step) * step * many, behavior: calm ? 'auto' : 'smooth' });
    });
  }
  strip.addEventListener('scroll', paint, { passive: true });
  new ResizeObserver(paint).observe(strip);
  // Another layout, or other columns
  new MutationObserver(paint).observe(strip, { childList: true, attributeFilter: ['class'] });
  paint();
}
