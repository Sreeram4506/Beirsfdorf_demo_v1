// Made-up documents for tests. Nothing here comes from a real study.
import { createCanvas } from '@napi-rs/canvas';
import { strToU8, zipSync } from 'fflate';

// Minimal one-page PDF.
export function pdf(line) {
  const stream = `BT /F1 18 Tf 72 700 Td (${line}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const start = body.length;
  return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
}

// Minimal Word file with one table row.
export const docx = (...cells) => zipSync({
  '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
  'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr>${
    cells.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr></w:tbl></w:body></w:document>`),
});

// A picture of a page, as a scanner would make it.
export function picture(...lines) {
  const canvas = createCanvas(850, 1100);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 850, 1100);
  context.fillStyle = '#222';
  context.font = '20px Helvetica';
  lines.forEach((line, i) => context.fillText(line, 80, 100 + i * 36));
  return canvas;
}

// A PDF whose pages are pictures (scans) or, for a plain string, real text.
export function mixedPdf(...pages) {
  const objects = [];
  const add = (...parts) => objects.push(Buffer.concat(parts.map((part) => Buffer.from(part))));
  const stream = (dictionary, data) => add(`<< ${dictionary} /Length ${data.length} >>\nstream\n`, data, '\nendstream');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((page, i) => {
    const id = 3 + i * 3;
    const isText = typeof page === 'string';
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${id + 1} 0 R /Resources << ${isText ? `/Font << /F ${id + 2} 0 R >>` : `/XObject << /I ${id + 2} 0 R >>`} >> >>`);
    stream('', isText ? `BT /F 12 Tf 72 700 Td (${page}) Tj ET` : 'q 612 0 0 792 0 0 cm /I Do Q');
    if (isText) add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    else stream(`/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, page.toBuffer('image/jpeg', 85));
  });
  const parts = [Buffer.from('%PDF-1.4\n')];
  let size = parts[0].length;
  const offsets = objects.map((object, i) => {
    const at = size;
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]);
    parts.push(part);
    size += part.length;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  return Buffer.concat([...parts, Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF`)]);
}
