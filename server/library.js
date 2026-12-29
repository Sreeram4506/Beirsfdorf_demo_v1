import { createHash } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { GridFSBucket, ObjectId } from 'mongodb';
import { extractLines, toChunks } from './extract.js';
import { createLock } from './lock.js';
import { createQueue } from './queue.js';
import { cleanPath, extensionOf, fileName, folderOf } from './paths.js';

const STOPWORDS = new Set(('a an the and or of on in for to is are was were be it its this that these those what which who when where why how ' +
  'do does did can could will would should have has had i me my we our us you your they their with from by at as about any all there ' +
  'show tell find give list please').split(' '));
const MAX_CHUNKS_PER_DOCUMENT = 4;
const MAX_TERMS = 30;

const tokens = (text) => String(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

export function searchTerms(query) {
  return [...new Set(tokens(query).filter((w) => !STOPWORDS.has(w)))].slice(0, MAX_TERMS);
}

const toDocument = ({ _id, revision, ...fields }) => ({ id: _id.toHexString(), ...fields });

async function readText(buffer, extension, options) {
  try {
    const { supported, lines, scanned, unreadPages } = await extractLines(buffer, extension, options);
    if (!supported) return { status: 'unsupported', chunks: [], scanned, unreadPages };
    return { status: lines.length > 0 ? 'ready' : 'no_text', chunks: toChunks(lines), scanned, unreadPages };
  } catch (error) {
    console.error(`Could not read text from a .${extension} file:`, error.name);
    return { status: 'failed', chunks: [], scanned: false, unreadPages: 0 };
  }
}

function limitPerDocument(rows) {
  const seen = new Map();
  return rows.filter(({ documentId }) => {
    const key = documentId.toHexString();
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return seen.get(key) <= MAX_CHUNKS_PER_DOCUMENT;
  });
}

const isFullyRead = (doc) => doc.status === 'ready' && !doc.unreadPages;

export async function openLibrary(db, { readPicture = null, parallelPictures } = {}) {
  const documents = db.collection('documents');
  const chunks = db.collection('chunks');
  const files = new GridFSBucket(db, { bucketName: 'files' });
  await Promise.all([
    documents.createIndex({ path: 1 }, { unique: true }),
    documents.createIndex({ sha256: 1 }),
    chunks.createIndex({ documentId: 1, position: 1 }),
    chunks.createIndex({ keywords: 'text', label: 'text', text: 'text' }, { weights: { keywords: 3, label: 2, text: 1 }, name: 'chunk_text' }),
  ]);

  // Changes run one at a time, so uploads of the same file cannot collide.
  // The queue covers this instance and the lock covers any others.
  const withLock = await createLock(db);
  const inQueue = createQueue();
  const inOrder = (work) => inQueue(() => withLock(work));

  async function storeFile(sha256, buffer) {
    if (await files.find({ _id: sha256 }).hasNext()) return;
    const upload = files.openUploadStreamWithId(sha256, sha256);
    upload.end(buffer);
    await finished(upload);
  }

  async function removeUnusedFile(sha256) {
    if (await documents.findOne({ sha256 })) return;
    if (await files.find({ _id: sha256 }).hasNext()) await files.delete(sha256);
  }

  // Reading can take minutes for a long scan, so it happens before the queue.
  async function add(rawPath, buffer, signal) {
    const path = cleanPath(rawPath);
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const stored = await documents.findOne({ path, sha256 });
    if (stored && isFullyRead(stored)) return { ...toDocument(stored), outcome: 'unchanged' };
    const reading = await readText(buffer, extensionOf(path), { readPicture, parallelPictures, signal });
    return inOrder(() => saveNow(path, sha256, buffer, reading));
  }

  async function saveNow(path, sha256, buffer, { status, chunks: parts, scanned, unreadPages }) {
    const previous = await documents.findOne({ path });
    const isSameFile = previous?.sha256 === sha256;
    const isBetter = status === 'ready' && (previous?.status !== 'ready' || unreadPages < (previous.unreadPages ?? 0));
    if (isSameFile && !isBetter) return { ...toDocument(previous), outcome: 'unchanged' };

    await storeFile(sha256, buffer);

    // New passages are written first. Updating "revision" then switches the
    // document over in one step, so a crash never leaves it half replaced.
    const _id = previous?._id ?? new ObjectId();
    const revision = new ObjectId();
    const keywords = tokens(path).join(' ');
    // Files without readable text still get one entry, so they can be found by name.
    const entries = parts.length > 0 ? parts : [{ label: '', text: '' }];
    await chunks.insertMany(entries.map(({ label, text }, position) => ({ documentId: _id, revision, position, keywords, label, text })));
    const fields = { path, name: fileName(path), folder: folderOf(path), extension: extensionOf(path), size: buffer.length, sha256, status, scanned, unreadPages, uploadedAt: new Date(), revision };
    await documents.updateOne({ _id }, { $set: fields }, { upsert: true });
    if (previous) {
      await chunks.deleteMany({ documentId: _id, revision: { $ne: revision } });
      if (!isSameFile) await removeUnusedFile(previous.sha256);
    }
    const outcome = isSameFile ? 'reread' : previous ? 'replaced' : 'added';
    return { ...toDocument({ _id, ...fields }), outcome };
  }

  async function removeNow(id) {
    const doc = await documents.findOneAndDelete({ _id: new ObjectId(id) });
    if (!doc) return false;
    await chunks.deleteMany({ documentId: doc._id });
    await removeUnusedFile(doc.sha256);
    return true;
  }

  async function list() {
    const rows = await documents.find().collation({ locale: 'en', numericOrdering: true }).sort({ path: 1 }).toArray();
    return rows.map(toDocument);
  }

  async function get(id) {
    const doc = await documents.findOne({ _id: new ObjectId(id) });
    if (!doc) return null;
    const [parts, copies] = await Promise.all([
      chunks.find({ documentId: doc._id, revision: doc.revision, text: { $ne: '' } }).sort({ position: 1 }).toArray(),
      documents.find({ sha256: doc.sha256, _id: { $ne: doc._id } }).sort({ path: 1 }).toArray(),
    ]);
    return {
      ...toDocument(doc),
      chunks: parts.map(({ _id, label, text }) => ({ id: _id.toHexString(), label, text })),
      copies: copies.map(({ _id, path }) => ({ id: _id.toHexString(), path })),
    };
  }

  async function runSearch($search, limit) {
    const score = { $meta: 'textScore' };
    const rows = await chunks.aggregate([
      { $match: { $text: { $search } } },
      { $addFields: { score } },
      { $sort: { score: -1, _id: 1 } },
      { $limit: limit * 5 },
      { $lookup: { from: 'documents', localField: 'documentId', foreignField: '_id', as: 'doc' } },
      { $unwind: '$doc' },
      { $match: { $expr: { $eq: ['$revision', '$doc.revision'] } } },
    ]).toArray();
    return limitPerDocument(rows).slice(0, limit).map(({ _id, documentId, label, text, doc }) => ({
      chunkId: _id.toHexString(), documentId: documentId.toHexString(), label, text, name: doc.name, path: doc.path, status: doc.status, scanned: Boolean(doc.scanned),
    }));
  }

  // Prefers passages containing every word, then falls back to any word.
  async function search(query, limit = 10) {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];
    const strict = terms.length > 1 ? await runSearch(terms.map((t) => `"${t}"`).join(' '), limit) : [];
    if (strict.length >= limit) return strict;
    const found = new Set(strict.map((r) => r.chunkId));
    const loose = (await runSearch(terms.join(' '), limit)).filter((r) => !found.has(r.chunkId));
    return [...strict, ...loose].slice(0, limit);
  }

  return {
    add,
    remove: (id) => inOrder(() => removeNow(id)),
    list,
    get,
    search,
    openFile: (doc) => files.openDownloadStream(doc.sha256),
  };
}
