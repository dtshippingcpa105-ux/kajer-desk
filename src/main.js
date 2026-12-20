import { icon } from './icons.js';
import { searchText, tools, translate } from './content.js';
import { converterView, mountConverter } from './converter.js';
import { mountScan, scanView } from './scan.js';
import { mountScanner } from './scanner.js';
import { scannerView } from './scanner-view.js';
import { registerDesk } from './pwa.js';
import { mountWorkspace } from './workspace.js';
import { cardView, homeView, relatedView, workspaceView } from './views.js';
import { animateRoute, initMotion, observeReveals } from './motion.js';

const main = document.querySelector('main');
const languageButtons = Array.from(document.querySelectorAll('[data-lang]'));
const publicDemo = document.documentElement.hasAttribute('data-public-demo');
const indexedTools = tools.map(tool => ({
  ...tool, localWord: !publicDemo && tool.id === 'word-to-pdf', terms: searchText(tool)
}));
let language = 'bn';
let mountedTool;
let workspace;
let filter = 'all';
let query = '';

try {
  if (localStorage.getItem('kajer-desk-language') === 'en') language = 'en';
} catch {
  // Language switching also works when storage is unavailable.
}

const t = (key, values) => translate(language, key, values);
const number = (value, precision = 0) => new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en', {
  maximumFractionDigits: precision
}).format(value);

function apply(root) {
  root.querySelectorAll('[data-t]').forEach(node => { node.textContent = t(node.dataset.t); });
  root.querySelectorAll('[data-a]').forEach(node => { node.setAttribute('aria-label', t(node.dataset.a)); });
  root.querySelectorAll('[data-placeholder]').forEach(node => { node.placeholder = t(node.dataset.placeholder); });
}

function renderTools() {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const list = indexedTools.filter(tool =>
    (filter === 'all' || tool.category === filter) && words.every(word => tool.terms.includes(word))
  );
  main.querySelector('.tool-grid').innerHTML = list.length
    ? list.map((tool, index) => cardView(tool, t, index)).join('')
    : `<p class="no-tools">${t('empty')}</p>`;
  main.querySelector('.tool-count').textContent = list.length === 1
    ? t('oneTool') : t('resultCount', { count: number(list.length) });
  main.querySelectorAll('[data-filter]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  });
}

function refresh() {
  document.documentElement.lang = language;
  document.title = mountedTool ? `${t(mountedTool.id)} · ${t('brand')}` : t('siteTitle');
  document.querySelector('meta[name=description]').content = mountedTool
    ? t(`${mountedTool.id}Desc`) : t('heroDescription');
  for (const button of languageButtons) button.setAttribute('aria-pressed', String(button.dataset.lang === language));
  apply(document);
  if (workspace) workspace.refresh();
  else renderTools();
  observeReveals(main, number);
}

function renderRoute(initial = false) {
  const requested = location.hash.slice(1);
  const nextTool = indexedTools.find(tool => tool.id === requested);
  if (!main.children.length || nextTool !== mountedTool) {
    workspace?.destroy();
    mountedTool = nextTool;
    const locale = { t, number, apply };
    if (nextTool?.id === 'bijoy-unicode') {
      main.innerHTML = converterView(nextTool);
      workspace = mountConverter(main.querySelector('form'), locale);
    } else if (nextTool?.id === 'scan-text') {
      main.innerHTML = scanView(nextTool);
      workspace = mountScan(main.querySelector('form'), locale);
    } else if (nextTool?.id === 'document-scanner') {
      main.innerHTML = scannerView(nextTool);
      workspace = mountScanner(main.querySelector('.document-scanner'), locale);
    } else if (nextTool) {
      main.innerHTML = workspaceView(nextTool);
      workspace = mountWorkspace(main.querySelector('form'), nextTool, locale);
    } else {
      workspace = undefined;
      main.innerHTML = homeView(publicDemo, indexedTools.length);
      main.querySelector('#tool-search').value = query;
    }
    if (nextTool) main.insertAdjacentHTML('beforeend', relatedView(nextTool, indexedTools));
    animateRoute(main);
  }
  refresh();
  if (!mountedTool && (requested === 'tools' || requested === 'privacy')) {
    requestAnimationFrame(() => document.getElementById(requested)?.scrollIntoView({ block: 'start' }));
  } else if (!initial) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
}

document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});
for (const button of languageButtons) {
  button.addEventListener('click', () => {
    language = button.dataset.lang;
    try {
      localStorage.setItem('kajer-desk-language', language);
    } catch {
      // The active language is retained until this tab is closed.
    }
    refresh();
  });
}
main.addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  renderTools();
});
main.addEventListener('input', event => {
  if (event.target.id !== 'tool-search') return;
  query = event.target.value;
  renderTools();
});
const menuToggle = document.querySelector('.menu-toggle');
const setMenu = open => {
  menuToggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('menu-open', open);
};
menuToggle.addEventListener('click', () => setMenu(menuToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('keydown', event => { if (event.key === 'Escape') setMenu(false); });
window.addEventListener('hashchange', () => {
  setMenu(false);
  if (workspace?.guard && location.hash !== '#document-scanner') {
    const destination = location.href;
    if (workspace.guard(() => { location.href = destination; })) {
      history.replaceState(null, '', '#document-scanner');
      return;
    }
  }
  renderRoute();
});
initMotion();
renderRoute(true);
registerDesk();
