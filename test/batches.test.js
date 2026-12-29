import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { connect } from '../server/database.js';
import { openLibrary } from '../server/library.js';

let mongo, database, library;
before(async () => {
  mongo = await MongoMemoryServer.create();
  database = await connect({ uri: mongo.getUri() });
  library = await openLibrary(database.db);
});
after(async () => { await database.close(); await mongo.stop(); });

const count = (name) => database.db.collection(name).countDocuments();

test('keeps one version when versions of a file arrive together, and leaves nothing behind', async () => {
  const versions = ['alpha', 'beta', 'gamma', 'beta'].map((word) => library.add('study.txt', Buffer.from(`Synthetic ${word}`)));
  await Promise.all([...versions, library.add('copy.txt', Buffer.from('Synthetic beta')), library.add('other.txt', Buffer.from('Synthetic delta'))]);
  const documents = await library.list();
  assert.deepEqual(documents.map((doc) => doc.path), ['copy.txt', 'other.txt', 'study.txt']);
  assert.equal(await count('chunks'), 3);
  assert.equal(await count('files.files'), new Set(documents.map((doc) => doc.sha256)).size);
  for (const doc of documents) {
    const parts = await library.openFile(doc).toArray();
    assert.equal(Buffer.concat(parts).toString(), (await library.get(doc.id)).chunks[0].text);
  }
});

test('reports each file of a group separately', async () => {
  const results = await library.addMany([
    { path: 'other.txt', data: Buffer.from('Synthetic delta') },
    { path: 'copy.txt', data: Buffer.from('Synthetic epsilon') },
    { path: 'new.bin', data: Buffer.from('x') },
  ]);
  assert.deepEqual(results.map((r) => [r.path, r.outcome, r.status]), [['other.txt', 'unchanged', 'ready'], ['copy.txt', 'replaced', 'ready'], ['new.bin', 'added', 'unsupported']]);
});
