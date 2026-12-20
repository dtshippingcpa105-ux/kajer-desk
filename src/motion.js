const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function observeReveals(root, format) {
  for (const node of root.querySelectorAll('[data-count]')) {
    const text = format(Number(node.dataset.count));
    if (node.textContent !== text) node.textContent = text;
  }
  root.querySelectorAll('[data-reveal], .stats').forEach(node => node.classList.add('is-visible'));
}

export function animateRoute(main) {
  if (reduced()) return;
  main.querySelector('.work-heading, .library-heading')?.animate(
    [{ transform: 'translateY(5px)' }, { transform: 'none' }],
    { duration: 220, easing: 'ease-out' }
  );
}

export function initMotion() {
  document.documentElement.classList.add('motion-ready');
  const header = document.querySelector('.site-header');
  const onScroll = () => header?.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const finePointer = window.matchMedia?.('(pointer: fine)').matches;
  if (!finePointer) return;

  let frame = 0;
  document.addEventListener('pointermove', event => {
    if (reduced() || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const hero = event.target.closest?.('.hero');
      if (!hero) {
        const resting = document.querySelector('.hero');
        resting?.style.setProperty('--px', 0);
        resting?.style.setProperty('--py', 0);
      } else {
        const box = hero.getBoundingClientRect();
        hero.style.setProperty('--px', ((event.clientX - box.left) / box.width - 0.5).toFixed(3));
        hero.style.setProperty('--py', ((event.clientY - box.top) / box.height - 0.5).toFixed(3));
      }
      const card = event.target.closest?.('.tool-card, .related-card');
      if (card) {
        const box = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${event.clientX - box.left}px`);
        card.style.setProperty('--my', `${event.clientY - box.top}px`);
      }
    });
  }, { passive: true });

}
