import { icon } from './icons.js';
import { searchText, tools, translate } from './content.js';
import { registerDesk } from './pwa.js';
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
let collection = '';
let routeId = 0;
const known = new Map(indexedTools.map(tool => [tool.id, tool]));
function readList(key) {
  try {
    return [...new Set(JSON.parse(localStorage.getItem(key)))].filter(id => known.has(id));
  } catch { return []; }
}
function storeList(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* Session only. */ }
}
const saved = new Set(readList('worknest-saved'));
let recent = readList('worknest-recent').slice(0, 6);
const theme = document.querySelector('.theme-switch');
function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#10241f' : '#073b31';
  theme.setAttribute('aria-pressed', String(dark));
}
setTheme(document.documentElement.dataset.theme === 'dark');
theme.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme !== 'dark');
  try { localStorage.setItem('worknest-theme', document.documentElement.dataset.theme); } catch {}
});

try {
  if (localStorage.getItem('kajer-desk-language') === 'en') language = 'en';
} catch {
  // Language switching also works when storage is unavailable.
}

const t = (key, values) => translate(language, key, values);
const formats = new Map();
function number(value, precision = 0) {
  const key = language + precision;
  if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en', { maximumFractionDigits: precision }));
  return formats.get(key).format(value);
}

function apply(root) {
  root.querySelectorAll('[data-t]').forEach(node => { const text = t(node.dataset.t); if (node.textContent !== text) node.textContent = text; });
  root.querySelectorAll('[data-a]').forEach(node => { node.setAttribute('aria-label', t(node.dataset.a)); });
  root.querySelectorAll('[data-placeholder]').forEach(node => { node.placeholder = t(node.dataset.placeholder); });
}

function renderTools() {
  const source = collection === 'recent' ? recent.map(id => known.get(id)) :
    collection === 'favourites' ? Array.from(saved, id => known.get(id)) : indexedTools;
  main.querySelector('[data-saved-count]').textContent = number(saved.size);
  main.querySelector('.recent-note').hidden = collection !== 'recent';
  main.querySelector('[data-clear-recent]').disabled = !recent.length;
  main.querySelector('#tools-title').textContent = t(collection || 'library');
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const list = source.filter(tool =>
    (filter === 'all' || tool.category === filter) && words.every(word => tool.terms.includes(word))
  );
  const grid = main.querySelector('.tool-grid');
  const empty = source.length ? 'empty' : collection === 'recent' ? 'noRecent' : 'noSaved';
  grid.innerHTML = list.length ? list.map((tool, index) => cardView(tool, t, index, saved.has(tool.id))).join('')
    : `<p class="no-tools">${t(empty)}</p>`;
  main.querySelector('.tool-count').textContent = list.length === 1
    ? t('oneTool') : t('resultCount', { count: number(list.length) });
  main.querySelectorAll('[data-filter]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  });
}

function refresh(initial = false) {
  document.documentElement.lang = language;
  document.title = mountedTool ? `${t(mountedTool.id)} · ${t('brand')}` : t('siteTitle');
  document.querySelector('meta[name=description]').content = mountedTool
    ? t(`${mountedTool.id}Desc`) : t('heroDescription');
  for (const button of languageButtons) button.setAttribute('aria-pressed', String(button.dataset.lang === language));
  // The default home is already localised, labelled and rendered by the build.
  if (initial && !mountedTool && !collection && language === 'bn' && main.querySelector('.tool-tile')) {
    if (saved.size) {
      main.querySelector('[data-saved-count]').textContent = number(saved.size);
      main.querySelectorAll('[data-save]').forEach(button => {
        if (saved.has(button.dataset.save)) button.setAttribute('aria-pressed', 'true');
      });
    }
    return;
  }
  apply(document);
  if (workspace) workspace.refresh();
  else if (main.querySelector('.tool-grid')) renderTools();
  observeReveals(main, number);
}

const loaders = {
  'bijoy-unicode': () => import('./converter.js'),
  'scan-text': () => import('./scan.js'),
  'document-scanner': async () => Object.assign({}, ...await Promise.all([import('./scanner.js'), import('./scanner-view.js')]))
};

async function renderRoute(initial = false) {
  const token = ++routeId;
  const requested = location.hash.slice(1);
  const nextTool = indexedTools.find(tool => tool.id === requested);
  collection = ['recent', 'favourites'].includes(requested) ? requested : '';
  if (collection || requested === 'tools' || requested === 'home') {
    filter = 'all';
    query = '';
    const search = main.querySelector('#tool-search');
    if (search) search.value = '';
  }
  for (const link of document.querySelectorAll('.mobile-dock a')) {
    if (link.hash === '#' + (requested || 'home')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!main.children.length || nextTool !== mountedTool || main.querySelector('[data-route-loading]')) {
    workspace?.destroy();
    workspace = undefined;
    mountedTool = nextTool;
    let module;
    if (nextTool) {
      main.innerHTML = '<div class="workspace" data-route-loading role="status"><progress></progress></div>';
      try {
        const load = loaders[nextTool.id] ?? (() => import('./workspace.js'));
        module = await load();
      } catch {
        if (token !== routeId) return;
        main.innerHTML = `<section data-route-loading class="workspace"><p role="alert" data-t="unavailable"></p><button class="button pick" data-t="retryTool" data-retry-tool></button></section>`;
        apply(main);
        return;
      }
      if (token !== routeId) return;
      recent = [nextTool.id, ...recent.filter(id => id !== nextTool.id)].slice(0, 6);
      storeList('worknest-recent', recent);
    }
    const { converterView, mountConverter, scanView, mountScan, scannerView, mountScanner, mountWorkspace } = module ?? {};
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
  refresh(initial);
  for (const link of main.querySelectorAll('.collections a')) {
    if (link.hash === location.hash) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!mountedTool && (collection || requested === 'tools' || requested === 'privacy')) {
    requestAnimationFrame(() => document.getElementById(collection ? 'tools' : requested)?.scrollIntoView({ block: 'start' }));
  } else if (!initial) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
}

document.querySelectorAll('[data-icon]').forEach(node => { if (!node.children.length) node.innerHTML = icon(node.dataset.icon); });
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
  if (event.target.closest('[data-retry-tool]')) return location.reload();
  const star = event.target.closest('[data-save]');
  if (star) {
    const id = star.dataset.save;
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    storeList('worknest-saved', [...saved]);
    star.setAttribute('aria-pressed', String(saved.has(id)));
    main.querySelector('[data-saved-count]').textContent = number(saved.size);
    if (collection === 'favourites') {
      renderTools();
      (main.querySelector('[data-save]') ?? main.querySelector('#tool-search')).focus({ preventScroll: true });
    }
    return;
  }
  if (event.target.closest('[data-clear-recent]')) {
    recent = [];
    storeList('worknest-recent', recent);
    renderTools();
    return;
  }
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
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (link && !mountedTool && link.hash === location.hash && link.hash !== '#main') {
    event.preventDefault();
    setMenu(false);
    void renderRoute();
  }
});
initMotion();
renderRoute(true);
registerDesk();
