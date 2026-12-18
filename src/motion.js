// Motion layer: scroll reveals, counters, hero parallax, card spotlight and route transitions.
// Everything here is decorative and switches off when the visitor prefers reduced motion.

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
let revealObserver;

function countUp(node, format) {
  const target = Number(node.dataset.count) || 0;
  const suffix = node.dataset.suffix ?? '';
  const show = value => { node.textContent = `${format(value)}${suffix}`; };
  if (reduced() || node.dataset.counted) {
    show(target);
    return;
  }
  node.dataset.counted = 'true';
  const start = performance.now();
  const duration = 1300;
  const step = now => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    show(Math.round(target * eased));
    if (progress < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function observeReveals(root, format) {
  const targets = root.querySelectorAll('[data-reveal], .stats');
  const counters = root.querySelectorAll('[data-count]');
  if (!('IntersectionObserver' in window) || reduced()) {
    targets.forEach(node => node.classList.add('is-visible'));
    counters.forEach(node => countUp(node, format));
    return;
  }
  // Counters that already ran only need their digits in the current language.
  counters.forEach(node => { if (node.dataset.counted) countUp(node, format); });
  revealObserver?.disconnect();
  revealObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      entry.target.querySelectorAll('[data-count]').forEach(node => countUp(node, format));
      revealObserver.unobserve(entry.target);
    }
  }, { threshold: 0.18, rootMargin: '0px 0px -40px 0px' });
  targets.forEach(node => {
    if (!node.classList.contains('is-visible')) revealObserver.observe(node);
  });
}

export function animateRoute(main) {
  if (reduced()) return;
  main.classList.remove('route-enter');
  void main.offsetWidth;
  main.classList.add('route-enter');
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
