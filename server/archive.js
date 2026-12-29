import { unzipSync } from 'fflate';
import { InputError, cleanPath, extensionOf, fileName, folderOf, isJunk } from './paths.js';

const MAX_ENTRIES = 5000;

const join = (...parts) => parts.filter(Boolean).join('/');

// SharePoint downloads a folder as a ZIP. Returns its files with library paths.
export function unpack(zipPath, buffer, maxBytes) {
  let bytes = 0;
  let count = 0;
  let entries;
  try {
    entries = unzipSync(buffer, {
      filter: ({ name, originalSize }) => {
        if (name.endsWith('/') || isJunk(name)) return false;
        bytes += originalSize;
        count += 1;
        if (bytes > maxBytes || count > MAX_ENTRIES) {
          throw new InputError('This ZIP is too large to unpack. Split it into smaller ZIPs, or upload the folder itself.');
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('This ZIP could not be opened. It may be damaged or password protected.');
  }
  const files = Object.entries(entries);
  const topFolders = new Set(files.map(([name]) => (name.includes('/') ? name.split('/')[0] : '')));
  const isSingleFolder = topFolders.size === 1 && !topFolders.has('');
  const wrapper = isSingleFolder ? '' : fileName(zipPath).replace(/\.zip$/i, '');
  return files.map(([name, data]) => ({ path: cleanPath(join(folderOf(zipPath), wrapper, name)), data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) }));
}

export const isZip = (path) => extensionOf(path) === 'zip';
