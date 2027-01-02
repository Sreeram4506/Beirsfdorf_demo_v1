export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `icons.svg#${name}`);
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

const FILE_ICONS = { pdf: 'picture_as_pdf', doc: 'description', docx: 'description' };

export const tile = (name) => el('span', { className: 'tile' }, icon(name));
export const fileTile = (fileName) => tile(FILE_ICONS[fileName.split('.').at(-1).toLowerCase()] ?? 'article');

export async function request(url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, headers: { 'x-crepo': '1', ...options.headers } });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Could not reach the app. Check that it is still running.');
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) window.dispatchEvent(new CustomEvent('signed-out', { detail: body.signInUrl }));
  throw new Error(body.error ?? 'Something went wrong.');
}

export const getJson = async (url) => (await request(url)).json();
export const postJson = (url, body, options = {}) =>
  request(url, { ...options, method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

export const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
export const documentLink = (id, chunkId) => `#/document/${id}${chunkId ? `/${chunkId}` : ''}`;
export const folderLink = (folder) => `#/library/${folder.split('/').map(encodeURIComponent).join('/')}`;

export const formatDate = (value) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export const SCAN_NOTE = 'Read from a scan. Check numbers against the original.';

// Files from SharePoint have a web address there. Uploaded ones do not.
export const dateLabel = (doc) => (doc.webUrl ? 'Modified' : 'Added');

export function readingNote({ status, unreadPages, scanned, webUrl }) {
  const retry = webUrl ? '' : ' Upload the file again to retry.';
  if (status !== 'ready') return unreadPages ? `Its pictures could not be read.${retry}` : STATUS_NOTES[status];
  if (unreadPages) return `${count(unreadPages, 'page')} could not be read.${retry}`;
  return scanned ? SCAN_NOTE : '';
}

export const STATUS_NOTES = {
  no_text: 'No readable text was found.',
  unsupported: 'This file type cannot be read. Only its name is searchable.',
  too_large: 'This file is too large to read. Only its name is searchable.',
  failed: 'The file could not be read. It may be damaged or password protected.',
};
