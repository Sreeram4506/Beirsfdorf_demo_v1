const MAX_PATH_LENGTH = 1000;
const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|~\$[^/]*|\._[^/]*)(\/|$)/i;

export class InputError extends Error {}

// Library paths are labels in the database, never locations on disk.
export function cleanPath(raw) {
  const parts = String(raw).normalize('NFC').split(/[\\/]+/).map((p) => p.trim()).filter((p) => p && p !== '.');
  const path = parts.join('/');
  if (!path || path.length > MAX_PATH_LENGTH || parts.includes('..') || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new InputError('The file has an invalid name or folder path.');
  }
  return path;
}

export const isJunk = (path) => JUNK.test(path);
export const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const extensionOf = (path) => (/\.([a-z0-9]+)$/i.exec(fileName(path))?.[1] ?? '').toLowerCase();
