import { createHash } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { GridFSBucket, ObjectId } from 'mongodb';
import { extractLines, toChunks } from './extract.js';
import { createLock } from './lock.js';
import { createBudget, createQueue } from './queue.js';
import { cleanPath, extensionOf, fileName, folderOf } from './paths.js';

const STOPWORDS = new Set(('a an the and or of on in for to is are was were be it its this that these those what which who when where why how ' +
  'do does did can could will would should have has had i me my we our us you your they their with from by at as about any all there ' +
  'show tell find give list please').split(' '));
const MAX_CHUNKS_PER_DOCUMENT = 4;
const MAX_TERMS = 30;
const PARALLEL_READS = 6;
const MAX_BATCH = 50;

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

// Waits for everything to end, even after a failure, so no write outlives its lock.
async function allDone(promises) {
  const results = await Promise.allSettled(promises);
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(({ value }) => value);
}

// Works out what saving a file changes. Without "fields", nothing does.
function planChange({ path, sha256, buffer, reading }, previous) {
  const { status, chunks: parts, scanned, unreadPages } = reading;
  const isSameFile = previous?.sha256 === sha256;
  const isBetter = status === 'ready' && (previous?.status !== 'ready' || unreadPages < (previous.unreadPages ?? 0));
  if (isSameFile && !isBetter) return { result: { ...toDocument(previous), outcome: 'unchanged' } };
  const _id = previous?._id ?? new ObjectId();
  const fields = { path, name: fileName(path), folder: folderOf(path), extension: extensionOf(path), size: buffer.length, sha256, status, scanned, unreadPages, uploadedAt: new Date(), revision: new ObjectId() };
  const outcome = isSameFile ? 'reread' : previous ? 'replaced' : 'added';
  return { _id, sha256, buffer, parts, fields, previous, result: { ...toDocument({ _id, ...fields }), outcome } };
}

// Files without readable text still get one entry, so they can be found by name.
function toEntries({ _id, parts, fields: { path, revision } }) {
  const keywords = tokens(path).join(' ');
  const entries = parts.length > 0 ? parts : [{ label: '', text: '' }];
  return entries.map(({ label, text }, position) => ({ documentId: _id, revision, position, keywords, label, text }));
}

const isFullyRead = (doc) => doc.status === 'ready' && !doc.unreadPages;

export async function openLibrary(db, { readPicture = null, parallelPictures = 12 } = {}) {
  const documents = db.collection('documents');
  const chunks = db.collection('chunks');
  const files = new GridFSBucket(db, { bucketName: 'files' });
  await Promise.all([
    documents.createIndex({ path: 1 }, { unique: true }),
    documents.createIndex({ sha256: 1 }),
    chunks.createIndex({ documentId: 1, position: 1 }),
    chunks.createIndex({ keywords: 'text', label: 'text', text: 'text' }, { weights: { keywords: 3, label: 2, text: 1 }, name: 'chunk_text' }),
  ]);

  // Changes run one at a time, so versions of the same file cannot collide.
  // The queue covers this instance and the lock covers any others.
  const withLock = await createLock(db);
  const inQueue = createQueue();
  const inOrder = (work) => inQueue(() => withLock(work));

  async function storeFile({ sha256, buffer }) {
    const upload = files.openUploadStreamWithId(sha256, sha256);
    upload.end(buffer);
    await finished(upload);
  }

  async function storeNewFiles(items) {
    const bySha = new Map(items.map((item) => [item.sha256, item]));
    const stored = await files.find({ _id: { $in: [...bySha.keys()] } }).toArray();
    for (const { _id } of stored) bySha.delete(_id);
    await allDone([...bySha.values()].map(storeFile));
  }

  async function removeUnusedFile(sha256) {
    if (await documents.findOne({ sha256 })) return;
    if (await files.find({ _id: sha256 }).hasNext()) await files.delete(sha256);
  }

  const pictureSlots = createBudget(parallelPictures);
  const readOptions = { readPicture, pictureSlots };

  // Reading can take minutes for a long scan, so it happens before the lock.
  async function addMany(incoming, signal) {
    const items = incoming.map(({ path, data }) => ({ path: cleanPath(path), buffer: data, sha256: createHash('sha256').update(data).digest('hex') }));
    const stored = new Map((await documents.find({ path: { $in: items.map((item) => item.path) } }).toArray()).map((doc) => [doc.path, doc]));
    const run = createBudget(PARALLEL_READS);
    return allDone(items.map((item) => run(1, async () => {
      const known = stored.get(item.path);
      if (known?.sha256 === item.sha256 && isFullyRead(known)) return { ...toDocument(known), outcome: 'unchanged' };
      return save({ ...item, reading: await readText(item.buffer, extensionOf(item.path), { ...readOptions, signal }) });
    })));
  }

  // Files that are ready at the same time are saved together, because each trip
  // to a hosted database takes time.
  const unsaved = [];

  function save(item) {
    const result = new Promise((resolve, reject) => { unsaved.push({ ...item, resolve, reject }); });
    inQueue(saveWaiting);
    return result;
  }

  // Takes one version of each path. Another version waits for the next batch.
  function takeBatch() {
    const paths = new Set();
    const batch = [];
    for (const item of unsaved.splice(0)) {
      if (batch.length < MAX_BATCH && !paths.has(item.path)) batch.push(item);
      else unsaved.push(item);
      paths.add(item.path);
    }
    return batch;
  }

  async function saveWaiting() {
    const batch = takeBatch();
    if (batch.length === 0) return;
    try {
      const results = await withLock(() => saveBatch(batch));
      batch.forEach(({ resolve }, i) => resolve(results[i]));
    } catch (error) {
      batch.forEach(({ reject }) => reject(error));
    }
  }

  async function saveBatch(batch) {
    const stored = new Map((await documents.find({ path: { $in: batch.map((item) => item.path) } }).toArray()).map((doc) => [doc.path, doc]));
    const planned = batch.map((item) => planChange(item, stored.get(item.path)));
    const changes = planned.filter(({ fields }) => fields);
    if (changes.length > 0) await writeChanges(changes);
    return planned.map(({ result }) => result);
  }

  // New passages are written first. Updating "revision" then switches a
  // document over in one step, so a crash never leaves it half replaced.
  async function writeChanges(changes) {
    await allDone([storeNewFiles(changes), chunks.insertMany(changes.flatMap(toEntries))]);
    await documents.bulkWrite(changes.map(({ _id, fields }) => ({ updateOne: { filter: { _id }, update: { $set: fields }, upsert: true } })));
    const replaced = changes.filter(({ previous }) => previous);
    if (replaced.length === 0) return;
    await chunks.deleteMany({ documentId: { $in: replaced.map(({ _id }) => _id) }, revision: { $nin: replaced.map(({ fields }) => fields.revision) } });
    for (const { previous, sha256 } of replaced) if (previous.sha256 !== sha256) await removeUnusedFile(previous.sha256);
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
    addMany,
    add: async (path, data, signal) => (await addMany([{ path, data }], signal))[0],
    remove: (id) => inOrder(() => removeNow(id)),
    list,
    get,
    search,
    openFile: (doc) => files.openDownloadStream(doc.sha256),
  };
}
