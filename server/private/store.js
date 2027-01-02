// The private search index: text and vectors taken from SharePoint, never the files.
import { ObjectId } from 'mongodb';
import { extractLines, toChunks } from '../extract.js';
import { extensionOf, fileName, folderOf } from '../paths.js';
import { createBudget } from '../queue.js';
import { createVectorIndex, fromBytes, toBytes } from './vectors.js';

const PARALLEL_PICTURES = 4;
const WORDS = /[\p{L}\p{M}\p{N}]+/gu;
const keywordsOf = (path) => (path.toLowerCase().match(WORDS) ?? []).join(' ');

export async function openStore(db, { models, readPicture }) {
  const documents = db.collection('sp_documents');
  const chunks = db.collection('sp_chunks');
  const folders = db.collection('sp_folders');
  const drives = db.collection('sp_drives');
  await Promise.all([
    documents.createIndex({ driveId: 1, itemId: 1 }, { unique: true }),
    folders.createIndex({ driveId: 1, itemId: 1 }, { unique: true }),
    chunks.createIndex({ documentId: 1, position: 1 }),
    chunks.createIndex({ keywords: 'text', label: 'text', text: 'text' }, { weights: { keywords: 3, label: 2, text: 1 }, name: 'sp_chunk_text' }),
  ]);
  const vectors = createVectorIndex();
  const pictureSlots = createBudget(PARALLEL_PICTURES);

  async function loadVectors() {
    let current = null;
    for await (const { _id, documentId, vector } of chunks.find({ vector: { $exists: true } }, { projection: { documentId: 1, vector: 1 } }).sort({ documentId: 1 })) {
      const id = documentId.toHexString();
      if (current?.id !== id) {
        if (current) vectors.set(current.id, current.entries);
        current = { id, entries: [] };
      }
      current.entries.push({ id: _id.toHexString(), vector: fromBytes(vector) });
    }
    if (current) vectors.set(current.id, current.entries);
  }
  await loadVectors();

  async function readText(buffer, extension) {
    try {
      const { supported, lines, scanned, unreadPages } = await extractLines(buffer, extension, { readPicture, pictureSlots });
      const status = !supported ? 'unsupported' : lines.length > 0 ? 'ready' : 'no_text';
      return { status, parts: toChunks(lines), scanned, unreadPages };
    } catch (error) {
      console.error(`Could not read text from a .${extension} file:`, error.name);
      return { status: 'failed', parts: [], scanned: false, unreadPages: 0 };
    }
  }

  const toEmbed = ({ label, text }) => (label ? `${label}\n${text}` : text);

  // Saves what a file says. New passages are written first, then "revision"
  // switches the document over, so a search never sees half a file.
  async function saveContent({ driveId, itemId, name, fields, buffer }) {
    const { parts, ...reading } = buffer ? await readText(buffer, extensionOf(name)) : { parts: [], status: 'too_large', scanned: false, unreadPages: 0 };
    const found = await models.embed(parts.map(toEmbed));
    const previous = await documents.findOne({ driveId, itemId });
    const _id = previous?._id ?? new ObjectId();
    const revision = new ObjectId();
    const keywords = keywordsOf(previous?.path ?? name);
    const entries = parts.length > 0
      ? parts.map(({ label, text }, position) => ({ _id: new ObjectId(), documentId: _id, revision, position, keywords, label, text, vector: toBytes(found[position]) }))
      : [{ _id: new ObjectId(), documentId: _id, revision, position: 0, keywords, label: '', text: '' }];
    await chunks.insertMany(entries);
    await documents.updateOne({ _id }, { $set: { driveId, itemId, name, ...fields, ...reading, revision, embedModel: models.embedModel } }, { upsert: true });
    vectors.set(_id.toHexString(), parts.length > 0 ? entries.map((entry, i) => ({ id: entry._id.toHexString(), vector: found[i] })) : []);
    await chunks.deleteMany({ documentId: _id, revision: { $ne: revision } });
  }

  async function removeDocuments(filter) {
    const ids = (await documents.find(filter, { projection: { _id: 1 } }).toArray()).map(({ _id }) => _id);
    if (ids.length === 0) return 0;
    ids.forEach((id) => vectors.remove(id.toHexString()));
    await documents.deleteMany({ _id: { $in: ids } });
    await chunks.deleteMany({ documentId: { $in: ids } });
    return ids.length;
  }

  // SharePoint does not report the files inside a renamed folder, so paths are
  // worked out from the folders' ids.
  async function updatePaths(driveId, prefix, filter = {}) {
    const byId = new Map((await folders.find({ driveId }).toArray()).map((folder) => [folder.itemId, folder]));
    function folderPath(id) {
      const names = [];
      for (let folder = byId.get(id); folder && !folder.isRoot && names.length < 200; folder = byId.get(folder.parentId)) names.unshift(folder.name);
      return names;
    }
    for await (const doc of documents.find({ driveId, ...filter }, { projection: { name: 1, parentId: 1, path: 1 } })) {
      const path = [...prefix, ...folderPath(doc.parentId), doc.name].join('/');
      if (path === doc.path) continue;
      await chunks.updateMany({ documentId: doc._id }, { $set: { keywords: keywordsOf(path) } });
      await documents.updateOne({ _id: doc._id }, { $set: { path, name: fileName(path), folder: folderOf(path), extension: extensionOf(path) } });
    }
  }

  // After a change of embedding model, old vectors mean nothing to the new one.
  async function renewVectors() {
    for await (const doc of documents.find({ embedModel: { $ne: models.embedModel } })) {
      const rows = await chunks.find({ documentId: doc._id, revision: doc.revision, text: { $ne: '' } }).sort({ position: 1 }).toArray();
      const found = await models.embed(rows.map(toEmbed));
      if (rows.length > 0) await chunks.bulkWrite(rows.map(({ _id }, i) => ({ updateOne: { filter: { _id }, update: { $set: { vector: toBytes(found[i]) } } } })));
      vectors.set(doc._id.toHexString(), rows.map(({ _id }, i) => ({ id: _id.toHexString(), vector: found[i] })));
      await documents.updateOne({ _id: doc._id }, { $set: { embedModel: models.embedModel } });
    }
  }

  return { documents, chunks, folders, drives, vectors, saveContent, removeDocuments, updatePaths, renewVectors };
}
