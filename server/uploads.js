import { InputError } from './paths.js';

export const PART_BYTES = 4 * 1024 * 1024; // Vercel refuses request bodies over 4.5 MB.
const KEEP_SECONDS = 60 * 60;
const UPLOAD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// Holds the parts of large files until the last one arrives. Parts of an
// upload that never finishes are deleted by the database.
export async function openUploads(db) {
  const parts = db.collection('uploadParts');
  await parts.createIndex({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });
  await parts.createIndex({ uploadId: 1, index: 1 }, { unique: true });

  async function savePart(uploadId, index, data) {
    await parts.updateOne({ uploadId, index }, { $set: { data, createdAt: new Date() } }, { upsert: true });
  }

  async function join(uploadId, total) {
    const rows = await parts.find({ uploadId }).sort({ index: 1 }).toArray();
    if (rows.length !== total || rows.some((row, i) => row.index !== i)) {
      throw new InputError('Part of this file did not arrive. Upload it again.');
    }
    return Buffer.concat(rows.map((row) => row.data.buffer.subarray(0, row.data.position)));
  }

  return { savePart, join, discard: (uploadId) => parts.deleteMany({ uploadId }) };
}

export function readUploadId(value) {
  if (!UPLOAD_ID.test(value ?? '')) throw new InputError('The upload is not valid.');
  return value;
}

export function readCount(value, { min, max }) {
  const number = /^\d{1,6}$/.test(value ?? '') ? Number(value) : -1;
  if (number < min) throw new InputError('The upload is not valid.');
  if (number > max) throw Object.assign(new Error('Too many parts.'), { type: 'entity.too.large' });
  return number;
}
