import { dateLabel, documentLink, el, formatDate, formatSize, getJson, icon, readingNote } from './shared.js';

const OPENS_IN_BROWSER = ['pdf', 'png', 'jpg', 'jpeg', 'txt'];
const COMMON_WORDS = new Set('the a an and or of in on for to with was were is are not that this it its as at by from but had has study'.split(' '));

const CLOSE_TO_BEST = 0.8;
const STEM_LENGTH = 6;

const keyWords = (text) => new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !COMMON_WORDS.has(w)).map((w) => w.slice(0, STEM_LENGTH)));

// Picks the lines of a cited passage that share the most words with the
// statement citing them. Marks the whole passage when no line shares a word.
export function linesToMark(lines, quote) {
  const wanted = keyWords(quote ?? '');
  const scores = lines.map((line) => [...keyWords(line)].filter((w) => wanted.has(w)).length);
  const best = Math.max(0, ...scores);
  return scores.map((score) => score >= best * CLOSE_TO_BEST);
}

const PREVIEW_LINES = 2;

export function matchingLines(text, query) {
  const lines = text.split('\n').filter((line) => line.trim());
  const marks = linesToMark(lines, query);
  return lines.filter((_, i) => marks[i]).slice(0, PREVIEW_LINES);
}

// Bolds the searched words inside a preview line.
export function withQueryWords(line, query) {
  const wanted = keyWords(query);
  return line.split(/([a-z0-9]+)/i).map((word) => (wanted.has(word.toLowerCase().slice(0, STEM_LENGTH)) ? el('strong', {}, word) : word));
}

function textNode(text, marked) {
  return marked ? el('mark', {}, text) : text;
}

// Table rows arrive as "cell | cell", so neighbouring rows become one table.
function passageBody(text, marks) {
  const nodes = [];
  let table = null;
  text.split('\n').forEach((line, i) => {
    if (!line.includes(' | ')) {
      table = null;
      nodes.push(el('p', {}, textNode(line, marks?.[i])));
      return;
    }
    if (!table) {
      table = el('tbody');
      nodes.push(el('div', { className: 'table-scroll' }, el('table', {}, table)));
    }
    table.append(el('tr', {}, ...line.split(' | ').map((cell) => el('td', {}, textNode(cell, marks?.[i])))));
  });
  return nodes;
}

function sheet(doc, { chunkId, quote }) {
  if (doc.chunks.length === 0) return el('div', { className: 'sheet' }, el('p', { className: 'problem' }, readingNote(doc)));
  const note = readingNote(doc);
  return el('div', { className: 'sheet' }, ...(note ? [el('p', { className: 'alert' }, icon('info'), el('span', {}, note))] : []), ...doc.chunks.flatMap((chunk, i) => {
    const marks = chunk.id === chunkId ? linesToMark(chunk.text.split('\n'), quote) : null;
    const isNewPart = chunk.label && chunk.label !== doc.chunks[i - 1]?.label;
    return [isNewPart && el('h3', {}, chunk.label), ...passageBody(chunk.text, marks)];
  }).filter(Boolean));
}

export async function documentView(id, { chunkId, quote, onClose, onDelete } = {}) {
  const doc = await getJson(`/api/documents/${encodeURIComponent(id)}`);
  const file = `/api/documents/${doc.id}/file`;
  const view = el('article', { className: 'document card' },
    el('header', {},
      el('div', { className: 'document-title' },
        el('h2', {}, doc.name),
        onClose && el('button', { type: 'button', className: 'icon-button', ariaLabel: 'Close source document', onclick: onClose }, icon('close'))),
      el('p', { className: 'mono' }, [onClose && doc.folder.replaceAll('/', ' / '), formatSize(doc.size), `${dateLabel(doc)} ${formatDate(doc.uploadedAt)}`].filter(Boolean).join(' · ')),
      el('div', { className: 'tools' },
        doc.webUrl && el('a', { className: 'button', href: doc.webUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('open_in_new'), 'Open in SharePoint'),
        !doc.webUrl && OPENS_IN_BROWSER.includes(doc.extension) && el('a', { className: 'button', href: file, target: '_blank' }, icon('open_in_new'), 'Open original'),
        el('a', { className: 'button', href: `${file}?download=1` }, icon('download'), 'Download'),
        onClose && el('a', { className: 'button', href: documentLink(doc.id, chunkId) }, icon('folder'), 'Show in library'),
        onDelete && !doc.webUrl && el('button', { type: 'button', className: 'delete', onclick: () => onDelete(doc) }, icon('delete'), 'Delete')),
      doc.copies.length > 0 && el('p', { className: 'copies' }, 'Also stored at ',
        ...doc.copies.flatMap((copy, i) => [i > 0 ? ', ' : '', el('a', { href: documentLink(copy.id) }, copy.path)]))),
    sheet(doc, { chunkId, quote }));
  return { doc, view };
}

export function revealMark(view) {
  view.querySelector('mark')?.scrollIntoView({ block: 'center' });
}
