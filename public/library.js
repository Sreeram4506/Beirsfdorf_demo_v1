import { documentView, matchingLines, revealMark, withQueryWords } from './document.js';
import { $, count, dateLabel, documentLink, el, fileTile, folderLink, formatDate, formatSize, getJson, icon, postJson, readingNote, request, tile } from './shared.js';

const openFolders = new Set();
let latest = 0; // Ignores a slow response once the user has moved on.

async function show(build, { searching = false } = {}) {
  latest += 1;
  const mine = latest;
  $('library').classList.toggle('searching', searching);
  try {
    const nodes = await build();
    if (mine === latest) {
      $('library-view').replaceChildren(...nodes.filter(Boolean));
      $('library').scrollTop = 0;
    }
  } catch (error) {
    if (mine === latest) $('library-view').replaceChildren(el('div', { className: 'alert problem', role: 'alert' }, icon('error'), el('span', {}, error.message)));
  }
  return mine === latest;
}

function buildTree(documents) {
  const root = { name: '', path: '', folders: new Map(), files: [] };
  for (const doc of documents) {
    let node = root;
    for (const name of doc.folder.split('/').filter(Boolean)) {
      if (!node.folders.has(name)) node.folders.set(name, { name, path: node.path ? `${node.path}/${name}` : name, folders: new Map(), files: [] });
      node = node.folders.get(name);
    }
    node.files.push(doc);
  }
  return root;
}

const fileCount = (node) => [...node.folders.values()].reduce((sum, child) => sum + fileCount(child), node.files.length);

function findFolder(root, path) {
  return path.split('/').filter(Boolean).reduce((node, name) => node?.folders.get(name), root);
}

function treeList(node, currentFolder) {
  return el('ul', {}, ...[...node.folders.values()].map((child) => {
    const summary = el('summary', {}, icon('folder'), icon('folder_open'), el('span', {}, child.name));
    const details = el('details', { open: openFolders.has(child.path) }, summary, treeList(child, currentFolder));
    details.addEventListener('toggle', () => {
      if (details.open) openFolders.add(child.path);
      else openFolders.delete(child.path);
    });
    summary.addEventListener('click', () => { location.hash = folderLink(child.path); });
    if (currentFolder === child.path) summary.setAttribute('aria-current', 'true');
    return el('li', {}, details);
  }));
}

function openPath(folder) {
  folder.split('/').filter(Boolean).reduce((path, name) => {
    const next = path ? `${path}/${name}` : name;
    openFolders.add(next);
    return next;
  }, '');
}

async function loadTree(currentFolder) {
  const { documents } = await getJson('/api/documents');
  const root = buildTree(documents);
  // A lone top folder says nothing, so show what is inside it.
  if (openFolders.size === 0 && root.folders.size === 1) openPath([...root.folders.keys()][0]);
  $('library-tree').replaceChildren(el('p', { className: 'label' }, 'Folders'), treeList(root, currentFolder));
  $('library-tree').hidden = root.folders.size === 0;
  $('library-tree').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  return root;
}

// The last part is where you are. On phones an open document shows only a
// link back to its folder.
function breadcrumbs(folder, documentName) {
  const parts = folder ? folder.split('/') : [];
  const links = [['All files', '#/library'], ...parts.map((part, i) => [part, folderLink(parts.slice(0, i + 1).join('/'))])];
  const linked = documentName ? links : links.slice(0, -1);
  return el('nav', { className: documentName ? 'crumbs of-document' : 'crumbs', ariaLabel: 'Folder path' },
    ...linked.flatMap(([name, href]) => [el('a', { href }, icon('arrow_back'), name), icon('chevron_right')]),
    documentName ? el('span', {}, documentName) : el('h1', {}, links.at(-1)[0]));
}

const problemNote = (doc) => (doc.status === 'ready' && !doc.unreadPages ? '' : readingNote(doc));

function folderTable(node) {
  return el('table', { className: 'listing' },
    el('thead', {}, el('tr', {}, ...['Name', 'Size', node.files.length > 0 ? dateLabel(node.files[0]) : 'Added'].map((title) => el('th', { scope: 'col' }, title)))),
    el('tbody', {},
      ...[...node.folders.values()].map((child) => el('tr', {},
        el('td', {}, el('a', { href: folderLink(child.path) }, tile('folder'), el('span', {}, child.name))),
        el('td', {}, count(fileCount(child), 'file')), el('td', {}))),
      ...node.files.map((doc) => el('tr', {},
        el('td', {}, el('a', { href: documentLink(doc.id) }, fileTile(doc.name), el('span', {}, doc.name)), problemNote(doc) && el('p', { className: 'muted' }, problemNote(doc))),
        el('td', {}, formatSize(doc.size)), el('td', {}, formatDate(doc.uploadedAt))))));
}

const noSharePointFiles = () => el('div', { className: 'card empty' }, tile('folder_open'),
  el('h1', {}, 'No files to show'),
  el('p', {}, 'Files appear here once they are read from SharePoint, if your account can open them there.'));

const emptyLibrary = () => (document.body.classList.contains('from-sharepoint') ? noSharePointFiles() : el('div', { className: 'card empty' }, tile('folder_open'),
  el('h1', {}, 'Your library is empty'),
  el('p', {}, 'Add a folder of studies to browse it here and ask questions about it.'),
  el('a', { className: 'button primary', href: '#/upload' }, icon('upload_file'), 'Add files')));

export function showFolder(folder) {
  return show(async () => {
    $('library-query').value = '';
    if (folder) openPath(folder);
    const root = await loadTree(folder);
    if (fileCount(root) === 0) return [emptyLibrary()];
    const node = findFolder(root, folder);
    if (!node) return [breadcrumbs(''), el('p', {}, 'This folder is no longer in the library.')];
    return [breadcrumbs(folder), el('div', { className: 'card flush' }, folderTable(node))];
  });
}

const shorten = (line) => (line.length > 260 ? `${line.slice(0, 260)}…` : line);

export function resultRow(hit, query, onOpen) {
  const href = documentLink(hit.documentId, hit.chunkId);
  const links = [el('a', { href, className: 'title' }, hit.name), el('a', { href, className: 'button small', tabIndex: -1, ariaHidden: 'true' }, 'Open')];
  if (onOpen) links.forEach((link) => link.addEventListener('click', (event) => onOpen(event, hit)));
  const place = [hit.path.slice(0, -hit.name.length - 1).replaceAll('/', ' / '), hit.label].filter(Boolean).join(' · ');
  const preview = hit.text
    ? matchingLines(hit.text, query).map((line) => el('p', {}, ...withQueryWords(shorten(line.replaceAll(' | ', ', ')), query)))
    : [el('p', {}, problemNote(hit))];
  return el('li', { className: 'card' },
    el('div', { className: 'result-head' }, fileTile(hit.name), el('div', {}, links[0], el('span', { className: 'mono' }, place)), links[1]),
    ...preview);
}

function searchLibrary(query) {
  return show(async () => {
    const { results } = await (await postJson('/api/search', { query })).json();
    if (results.length === 0) {
      return [el('div', { className: 'card empty' }, tile('search_off'), el('h1', {}, `No matches for “${query}”`), el('p', {}, 'Try fewer or different words, such as a study number.'))];
    }
    return [
      el('div', { className: 'results-head' }, el('h1', {}, `Best matches for “${query}”`), el('span', { className: 'mono' }, count(results.length, 'result'))),
      el('ul', { className: 'hits' }, ...results.map((hit) => resultRow(hit, query))),
    ];
  }, { searching: true });
}

async function deleteDocument(doc) {
  if (!confirm(`Delete "${doc.name}" from the library? This cannot be undone here. Your original file elsewhere is not affected.`)) return;
  try {
    await request(`/api/documents/${doc.id}`, { method: 'DELETE' });
    location.hash = folderLink(doc.folder);
  } catch (error) {
    alert(error.message);
  }
}

export async function showDocument(id, chunkId) {
  const isCurrent = await show(async () => {
    const { doc, view } = await documentView(id, { chunkId, onDelete: deleteDocument });
    openPath(doc.folder);
    await loadTree(doc.folder);
    view.prepend(breadcrumbs(doc.folder, doc.name));
    return [view];
  });
  if (isCurrent) revealMark($('library-view'));
}

export function startLibrary() {
  $('library-search').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = $('library-query').value.trim();
    if (query) searchLibrary(query);
    else showFolder('');
  });
  // The address does not change during a search, so the link alone may do nothing.
  $('back-to-folders').addEventListener('click', () => { if (location.hash === '#/library') showFolder(''); });
}
