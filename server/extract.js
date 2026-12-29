import { parseOffice } from 'officeparser';
import { openPdfPages, pictureToPng } from './pictures.js';
import { createQueue } from './queue.js';

const OFFICE_TYPES = new Set(['docx', 'pptx', 'xlsx', 'pdf', 'odt', 'odp', 'ods', 'rtf']);
const TEXT_TYPES = new Set(['txt', 'csv', 'md', 'tsv']);
const PICTURE_TYPES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const MIN_PAGE_TEXT = 50; // A page with fewer characters may be a scan with a stamped header.
const MIN_GAIN = 10;
const BLOCK_TYPES = new Set(['page', 'slide', 'sheet', 'heading', 'paragraph', 'table', 'row', 'list', 'cell']);
const CONTAINERS = { page: 'Page', slide: 'Slide', sheet: 'Sheet' };

const tidy = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

function containerLabel(node, index) {
  const { sheetName, slideNumber, pageNumber } = node.metadata ?? {};
  return `${CONTAINERS[node.type]} ${sheetName ?? slideNumber ?? pageNumber ?? index + 1}`;
}

// Flattens a parsed document to lines, keeping each table row on one line so
// that values which belong together (claim and study) stay together.
function toLines(node, label) {
  if (node.type === 'row') {
    const cells = (node.children ?? []).map((c) => tidy(c.text)).filter(Boolean);
    return cells.length > 0 ? [{ label, text: cells.join(' | ') }] : [];
  }
  const children = node.children ?? [];
  if (!children.some((c) => BLOCK_TYPES.has(c.type))) {
    const text = tidy(node.text);
    return text ? [{ label, text, heading: node.type === 'heading' }] : [];
  }
  return children.flatMap((child) => toLines(child, label));
}

function withHeadings(lines) {
  let current = '';
  return lines.map(({ label, text, heading }) => {
    if (heading) current = text;
    return { label: label || current, text };
  });
}

const pictureLines = (label, text) => text.split('\n').map(tidy).filter(Boolean).map((line) => ({ label, text: line }));

const inDrawingOrder = createQueue(); // A drawn page takes a lot of memory.

// Reads pictures side by side, as far as "pictureSlots" allows. Those that fail
// or run out of time are null.
function readPictures(count, toPng, { readPicture, signal, pictureSlots }) {
  return Promise.all(Array.from({ length: count }, (_, index) => pictureSlots(1, async () => {
    if (signal?.aborted) return null;
    try {
      return await readPicture(await inDrawingOrder(() => toPng(index)), signal);
    } catch (error) {
      console.error('Could not read a picture:', error.name, error.status ?? '');
      return null;
    }
  })));
}

async function readImage(buffer, options) {
  const png = await inDrawingOrder(() => pictureToPng(buffer));
  const [text] = await readPictures(1, () => png, options);
  return { supported: true, lines: pictureLines('', text ?? ''), scanned: Boolean(text), unreadPages: text === null ? 1 : 0 };
}

// Replaces pages that have little or no text of their own with what the picture says.
async function readScannedPages(buffer, pages, options) {
  const scans = pages.filter(({ size }) => size < MIN_PAGE_TEXT);
  if (scans.length === 0) return { lines: pages.flatMap((page) => page.lines), scanned: false, unreadPages: 0 };
  const pdf = await openPdfPages(buffer);
  try {
    const texts = await readPictures(scans.length, (i) => pdf.toPng(scans[i].number), options);
    const found = new Map(scans.map((page, i) => [page, texts[i]]).filter(([page, text]) => (text?.length ?? 0) > page.size + MIN_GAIN));
    return {
      lines: pages.flatMap((page) => (found.has(page) ? pictureLines(page.label, found.get(page)) : page.lines)),
      scanned: found.size > 0,
      unreadPages: texts.filter((text) => text === null).length,
    };
  } finally {
    await pdf.close();
  }
}

// Returns { supported, lines: [{ label, text }], scanned, unreadPages }. Pictures
// and scanned pages are read only when "readPicture" is given.
export async function extractLines(buffer, extension, options = {}) {
  const plain = { supported: true, scanned: false, unreadPages: 0 };
  if (TEXT_TYPES.has(extension)) {
    const lines = buffer.toString('utf8').split(/\r?\n/).map(tidy).filter(Boolean);
    return { ...plain, lines: lines.map((text) => ({ label: '', text })) };
  }
  if (PICTURE_TYPES.has(extension) && options.readPicture) return readImage(buffer, options);
  if (!OFFICE_TYPES.has(extension)) return { ...plain, supported: false, lines: [] };
  const parsed = await parseOffice(buffer, { fileType: extension, ocr: false, allowRemoteAssets: false });
  const parts = parsed.content.map((node, index) => {
    const label = node.type in CONTAINERS ? containerLabel(node, index) : '';
    return { label, lines: toLines(node, label), size: tidy(node.text).length, number: node.metadata?.pageNumber ?? index + 1 };
  });
  if (extension === 'pdf' && options.readPicture) {
    const result = await readScannedPages(buffer, parts, options);
    return { ...plain, ...result, lines: withHeadings(result.lines) };
  }
  return { ...plain, lines: withHeadings(parts.flatMap((part) => part.lines)) };
}

const CHUNK_SIZE = 1200;

export function toChunks(lines) {
  const pieces = lines.flatMap(({ label, text }) =>
    (text.match(new RegExp(`[\\s\\S]{1,${CHUNK_SIZE}}`, 'g')) ?? []).map((part) => ({ label, text: part })));
  const chunks = [];
  for (const piece of pieces) {
    const last = chunks.at(-1);
    if (last && last.label === piece.label && last.text.length + piece.text.length < CHUNK_SIZE) {
      chunks[chunks.length - 1] = { label: last.label, text: `${last.text}\n${piece.text}` };
    } else {
      chunks.push(piece);
    }
  }
  return chunks;
}
