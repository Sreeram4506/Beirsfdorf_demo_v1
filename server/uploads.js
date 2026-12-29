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
    const [sizes] = await parts.aggregate([
      { $match: { uploadId, index: { $lt: total } } },
      { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: { $binarySize: '$data' } } } },
    ]).toArray();
    if (sizes?.count !== total) throw new InputError('Part of this file did not arrive. Upload it again.');
    // Copies one part at a time, so the file is never in memory twice.
    const file = Buffer.alloc(sizes.bytes);
    let at = 0;
    for await (const { data } of parts.find({ uploadId }).sort({ index: 1 }).limit(total).batchSize(1)) {
      at += Buffer.from(data.buffer.buffer, data.buffer.byteOffset, data.position).copy(file, at);
    }
    return file;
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
