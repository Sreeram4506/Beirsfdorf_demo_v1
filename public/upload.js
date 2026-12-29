import { $, count, documentLink, el, getJson, icon, readingNote, request, tile } from './shared.js';

const PARALLEL_UPLOADS = 6;
const PART_BYTES = 4 * 1024 * 1024; // The same as in server/uploads.js.
const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|~\$[^/]*|\._[^/]*)(\/|$)/i;
let busy = false;

const readEntries = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));
const readFile = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));

async function filesInEntry(entry) {
  const path = entry.fullPath.replace(/^\//, '');
  if (entry.isFile) return [{ path, file: await readFile(entry) }];
  const reader = entry.createReader();
  const found = [];
  // The browser returns a folder's contents in batches until one is empty.
  for (let batch = await readEntries(reader); batch.length > 0; batch = await readEntries(reader)) {
    for (const child of batch) found.push(...await filesInEntry(child));
  }
  return found;
}

const fromInput = (input) => [...input.files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));

// Hosts limit the size of one request, so larger files are sent in parts.
async function sendParts(file) {
  const id = crypto.randomUUID();
  const total = String(Math.ceil(file.size / PART_BYTES));
  for (let i = 0; i < Number(total); i += 1) {
    const body = file.slice(i * PART_BYTES, (i + 1) * PART_BYTES);
    await request(`/api/uploads/${id}/${i}`, { method: 'PUT', body, headers: { 'x-upload-parts': total } });
  }
  return { 'x-upload-id': id, 'x-upload-parts': total };
}

async function sendFile({ path, file }) {
  try {
    const headers = { 'x-file-path': encodeURIComponent(path) };
    const res = file.size > PART_BYTES
      ? await request('/api/files', { method: 'POST', headers: { ...headers, ...await sendParts(file) } })
      : await request('/api/files', { method: 'POST', body: file, headers });
    return (await res.json()).files;
  } catch (error) {
    return [{ path, outcome: 'error', message: error.message }];
  }
}

async function sendAll(items, onProgress) {
  const results = [];
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      results.push(...await sendFile(item));
      done += 1;
      onProgress(done, item.path);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_UPLOADS }, worker));
  return results;
}

function describe(results) {
  const total = (outcome) => results.filter((r) => r.outcome === outcome).length;
  return [
    total('added') && `${count(total('added'), 'file')} added`,
    total('replaced') && `${total('replaced')} replaced with a newer version`,
    total('reread') && `${total('reread')} read again`,
    total('unchanged') && `${total('unchanged')} already in the library`,
    total('error') && `${total('error')} not uploaded`,
  ].filter(Boolean).join(', ') || 'No files found';
}

function showStage(stage) {
  $('drop').hidden = stage !== 'ready';
  $('upload-busy').hidden = stage !== 'busy';
  if (stage !== 'done') {
    $('upload-result').replaceChildren();
    $('upload-issues').replaceChildren();
  }
}

function showResults(results) {
  const stored = results.some((r) => r.outcome !== 'error');
  $('upload-result').replaceChildren(el('div', { className: 'card' },
    el('div', { className: 'card-head' }, tile(stored ? 'check_circle' : 'error'), el('span', { className: 'title' }, describe(results))),
    el('div', { className: 'actions' },
      stored && el('a', { href: '#/ask', className: 'button primary' }, 'Ask a question'),
      el('button', { type: 'button', onclick: () => showStage('ready') }, 'Add more files'))));
  const issues = results.filter((r) => r.outcome === 'error' || r.status !== 'ready' || r.unreadPages);
  if (issues.length === 0) return;
  const allStored = issues.every((r) => r.outcome !== 'error');
  $('upload-issues').replaceChildren(el('div', { className: 'alert problem', role: 'alert' }, icon('warning'),
    el('div', {},
      el('p', { className: 'title' }, `${count(issues.length, 'file')} ${allStored ? 'could not be fully read' : 'to check'}`),
      el('ul', {}, ...issues.map((r) => el('li', {},
        r.id ? el('a', { href: documentLink(r.id) }, r.path) : el('span', {}, r.path),
        el('span', {}, r.message ?? `Stored. ${readingNote(r)}`)))))));
}

async function upload(gather) {
  if (busy) return;
  busy = true;
  showStage('busy');
  const bar = $('upload-progress');
  bar.removeAttribute('value');
  $('upload-count').textContent = '';
  $('upload-current').textContent = 'Reading your files…';
  try {
    const items = (await gather()).filter(({ path }) => !JUNK.test(path));
    bar.max = Math.max(items.length, 1);
    const onProgress = (done, path) => {
      bar.value = done;
      $('upload-count').textContent = `${done.toLocaleString('en-US')} of ${count(items.length, 'file')} uploaded`;
      $('upload-current').textContent = path ? `Added ${path.replaceAll('/', ' / ')}` : '';
    };
    onProgress(0);
    const results = await sendAll(items, onProgress);
    showStage('done');
    showResults(results);
  } catch {
    showStage('ready');
    $('upload-issues').replaceChildren(el('div', { className: 'alert problem', role: 'alert' }, icon('error'), el('span', {}, 'Those files could not be read. Try again, or use Choose files.')));
  } finally {
    busy = false;
  }
}

async function showPrivacy() {
  const { enabled, isLocal, host } = await getJson('/api/settings');
  if (!enabled || isLocal) return;
  $('upload-privacy').textContent = `Pictures and scanned pages are sent to ${host === 'api.openai.com' ? 'OpenAI' : host} to read their text. Other files are read without it.`;
}

export function startUpload() {
  showPrivacy().catch(() => { $('upload-privacy').textContent = 'Pictures and scanned pages may be sent to an AI service to read their text.'; });
  const drop = $('drop');
  for (const [button, input] of [['pick-files', 'files-input'], ['pick-folder', 'folder-input'], ['pick-zip', 'zip-input']]) {
    $(button).addEventListener('click', () => $(input).click());
    $(input).addEventListener('change', () => {
      const items = fromInput($(input));
      $(input).value = '';
      if (items.length > 0) upload(async () => items);
    });
  }
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());
  drop.addEventListener('dragover', () => drop.classList.add('over'));
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (event) => {
    drop.classList.remove('over');
    // Entries must be read before the event ends.
    const entries = [...event.dataTransfer.items].map((item) => item.webkitGetAsEntry()).filter(Boolean);
    if (entries.length > 0) upload(async () => (await Promise.all(entries.map(filesInEntry))).flat());
  });
  window.addEventListener('beforeunload', (event) => { if (busy) event.preventDefault(); });
}
