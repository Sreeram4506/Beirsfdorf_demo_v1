import { showAsk, startAsk } from './ask.js';
import { showDocument, showFolder, startLibrary } from './library.js';
import { startSession } from './session.js';
import { $ } from './shared.js';
import { startUpload } from './upload.js';

const PAGES = ['ask', 'library', 'upload'];

function openPage(page) {
  setMenu(false);
  PAGES.forEach((name) => { $(name).hidden = name !== page; });
  document.querySelectorAll('.top nav a').forEach((link) => {
    if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

const isMenuOpen = () => $('menu-button').getAttribute('aria-expanded') === 'true';

function setMenu(open) {
  const wasOpen = isMenuOpen();
  $('menu-button').setAttribute('aria-expanded', String(open));
  document.querySelector('main').inert = open;
  if (open) $('menu-close').focus();
  else if (wasOpen) $('menu-button').focus();
}

function startMenu() {
  $('menu-button').addEventListener('click', () => setMenu(true));
  $('menu-close').addEventListener('click', () => setMenu(false));
  $('menu-backdrop').addEventListener('click', () => setMenu(false));
  $('menu').addEventListener('click', (event) => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && isMenuOpen()) setMenu(false); });
}

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function route() {
  const [page, ...rest] = location.hash.replace(/^#\//, '').split('/').map(decode);
  if (page === 'document') {
    openPage('library');
    return showDocument(rest[0], rest[1]);
  }
  if (page === 'library') {
    openPage('library');
    return showFolder(rest.filter(Boolean).join('/'));
  }
  if (page === 'upload') return openPage('upload');
  openPage('ask');
  return showAsk();
}

startSession();
startMenu();
startAsk();
startLibrary();
startUpload();
window.addEventListener('hashchange', route);
route();
