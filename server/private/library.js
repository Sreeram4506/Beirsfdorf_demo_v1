// The library as one signed-in person may see it. Every result is checked with
// SharePoint, using that person's own sign-in, before it is used for anything.
import { ObjectId } from 'mongodb';
import { searchTerms } from '../library.js';
import { itemKey } from './graph.js';

const CANDIDATES = 300; // Passages taken from each kind of search.
const CHECK_AT_ONCE = 80; // Files whose permissions are checked in one go.
const MAX_TO_RERANK = 40;
const MAX_PER_DOCUMENT = 4;
const RANK_OFFSET = 60; // Usual value for reciprocal rank fusion.
const LIST_MS = 5 * 60 * 1000;

const toDocument = ({ _id, path, name, folder, extension, size, status, scanned, unreadPages, uploadedAt, webUrl }) => ({
  id: _id.toHexString(), path, name, folder, extension, size, status, scanned, unreadPages, uploadedAt, webUrl,
});

// Merges ranked lists: a passage near the top of several lists comes first.
function fuse(lists) {
  const scores = new Map();
  for (const list of lists) list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RANK_OFFSET + rank)));
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

function limitPerDocument(rows, limit) {
  const seen = new Map();
  return rows.filter(({ doc }) => {
    const id = doc._id.toHexString();
    seen.set(id, (seen.get(id) ?? 0) + 1);
    return seen.get(id) <= MAX_PER_DOCUMENT;
  }).slice(0, limit);
}

// "session" only remembers which files were listed a moment ago.
export function createUserLibrary({ store, models, graph, audit, user, session }) {
  const { documents, chunks, vectors } = store;
  const placed = { path: { $type: 'string' } };

  async function findVisible(docs) {
    const keys = await graph.findVisible(docs);
    return docs.filter((doc) => keys.has(itemKey(doc)));
  }

  async function findDocument(id) {
    const doc = await documents.findOne({ _id: new ObjectId(id), ...placed });
    return doc && (await findVisible([doc]))[0];
  }

  async function searchWords($search) {
    const rows = await chunks.find({ $text: { $search } }, { projection: { score: { $meta: 'textScore' } } }).sort({ score: { $meta: 'textScore' } }).limit(CANDIDATES).toArray();
    return rows.map(({ _id }) => _id.toHexString());
  }

  async function findCandidates(query) {
    const terms = searchTerms(query);
    const [all, any, alike] = await Promise.all([
      terms.length > 1 ? searchWords(terms.map((term) => `"${term}"`).join(' ')) : [],
      terms.length > 0 ? searchWords(terms.join(' ')) : [],
      models.embed([query]).then(([vector]) => vectors.search(vector, CANDIDATES)),
    ]);
    const order = fuse([all, any, alike]);
    const rows = new Map((await chunks.find({ _id: { $in: order.map((id) => new ObjectId(id)) } }, { projection: { vector: 0 } }).toArray()).map((row) => [row._id.toHexString(), row]));
    const docs = new Map((await documents.find({ _id: { $in: [...rows.values()].map((row) => row.documentId) }, ...placed }).toArray()).map((doc) => [doc._id.toHexString(), doc]));
    return order.flatMap((id) => {
      const row = rows.get(id);
      const doc = row && docs.get(row.documentId.toHexString());
      return doc && row.revision.equals(doc.revision) ? [{ id, label: row.label, text: row.text, doc }] : [];
    });
  }

  // Goes down the list until there are enough passages from files this person can open.
  async function keepVisible(candidates) {
    const docs = [...new Map(candidates.map(({ doc }) => [itemKey(doc), doc])).values()];
    const visible = new Set();
    let kept = [];
    for (let i = 0; i < docs.length && kept.length < MAX_TO_RERANK; i += CHECK_AT_ONCE) {
      (await graph.findVisible(docs.slice(i, i + CHECK_AT_ONCE))).forEach((key) => visible.add(key));
      kept = candidates.filter(({ doc }) => visible.has(itemKey(doc)));
    }
    return kept.slice(0, MAX_TO_RERANK);
  }

  async function putInOrder(query, rows) {
    if (rows.length < 2) return rows;
    try {
      return (await models.rerank(query, rows.map(({ doc, label, text }) => [doc.path, label, text].filter(Boolean).join('\n')))).map((i) => rows[i]);
    } catch (error) {
      console.error('Reranking failed, so the first order was kept:', error.name, error.status ?? '');
      return rows;
    }
  }

  async function search(query, limit = 10) {
    const rows = limitPerDocument(await putInOrder(query, await keepVisible(await findCandidates(query))), limit);
    audit({ user, action: 'search', documents: [...new Set(rows.map(({ doc }) => doc._id.toHexString()))] });
    return rows.map(({ id, label, text, doc }) => ({
      chunkId: id, documentId: doc._id.toHexString(), label, text, name: doc.name, path: doc.path, status: doc.status, scanned: Boolean(doc.scanned),
    }));
  }

  // Names are checked again every five minutes. Opening a file is checked every time.
  async function list() {
    if (!session.listed || session.listed.until < Date.now()) {
      const docs = await documents.find(placed).collation({ locale: 'en', numericOrdering: true }).sort({ path: 1 }).toArray();
      session.listed = { until: Date.now() + LIST_MS, documents: (await findVisible(docs)).map(toDocument) };
      audit({ user, action: 'list', count: session.listed.documents.length });
    }
    return session.listed.documents;
  }

  async function get(id) {
    const doc = await findDocument(id);
    if (!doc) return null;
    audit({ user, action: 'open', documents: [id] });
    const rows = await chunks.find({ documentId: doc._id, revision: doc.revision, text: { $ne: '' } }, { projection: { vector: 0 } }).sort({ position: 1 }).toArray();
    return { ...toDocument(doc), chunks: rows.map(({ _id, label, text }) => ({ id: _id.toHexString(), label, text })), copies: [] };
  }

  // The file itself always comes from SharePoint, so its size may differ from the index.
  async function openFile({ id }) {
    const doc = await documents.findOne({ _id: new ObjectId(id) });
    const file = await graph.openFile(doc);
    audit({ user, action: 'download', documents: [id] });
    return file;
  }

  return { search, list, get, openFile, isLive: true };
}
