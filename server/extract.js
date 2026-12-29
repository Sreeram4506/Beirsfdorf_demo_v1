import { parseOffice } from 'officeparser';

const OFFICE_TYPES = new Set(['docx', 'pptx', 'xlsx', 'pdf', 'odt', 'odp', 'ods', 'rtf']);
const TEXT_TYPES = new Set(['txt', 'csv', 'md', 'tsv']);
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

// Returns { supported, lines: [{ label, text }] }.
export async function extractLines(buffer, extension) {
  if (TEXT_TYPES.has(extension)) {
    const lines = buffer.toString('utf8').split(/\r?\n/).map(tidy).filter(Boolean);
    return { supported: true, lines: lines.map((text) => ({ label: '', text })) };
  }
  if (!OFFICE_TYPES.has(extension)) return { supported: false, lines: [] };
  const parsed = await parseOffice(buffer, { fileType: extension, ocr: false, allowRemoteAssets: false });
  const lines = parsed.content.flatMap((node, index) => toLines(node, node.type in CONTAINERS ? containerLabel(node, index) : ''));
  return { supported: true, lines: withHeadings(lines) };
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
