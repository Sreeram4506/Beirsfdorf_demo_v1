import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { readSettings } from '../server/chat.js';
import { connect } from '../server/database.js';
import { openLibrary } from '../server/library.js';
import { createPictureReader } from '../server/pictures.js';
import { startFakeOpenAI } from './fake-openai.js';
import { mixedPdf, pdf, picture } from './synthetic.js';

let mongo, database, fake, library, plain;
const png = picture('Synthetic study 9003').toBuffer('image/png');

before(async () => {
  [mongo, fake] = await Promise.all([MongoMemoryServer.create(), startFakeOpenAI()]);
  database = await connect({ uri: mongo.getUri() });
  const settings = readSettings({ OPENAI_API_KEY: '<TEST_KEY>', OPENAI_BASE_URL: fake.url });
  library = await openLibrary(database.db, { readPicture: createPictureReader(settings) });
  plain = await openLibrary(database.db);
});
after(async () => { fake.close(); await database.close(); await mongo.stop(); });

function next(...texts) {
  fake.requests.length = 0;
  fake.pictureTexts.splice(0, Infinity, ...texts);
}

test('reads an image, keeps its lines and marks it as scanned', async () => {
  next('Synthetic study 9003\nGlowscore | 58.3');
  const doc = await library.add('scans/page.png', png);
  assert.equal(doc.status, 'ready');
  assert.equal(doc.scanned, true);
  assert.equal((await library.get(doc.id)).chunks[0].text, 'Synthetic study 9003\nGlowscore | 58.3');
  const [hit] = await library.search('glowscore');
  assert.equal(hit.scanned, true);
  assert.equal(fake.requests[0].store, false);
  assert.ok(!JSON.stringify(fake.requests).includes('page.png'));
});

test('sends only the pages of a PDF that have no text of their own', async () => {
  next('Scanned moisture table');
  const doc = await library.add('scans/mixed.pdf', mixedPdf('This page has real text that is long enough to be read directly by the app.', picture('x')));
  assert.equal(fake.requests.length, 1);
  const { chunks } = await library.get(doc.id);
  assert.deepEqual(chunks.map((c) => c.label), ['Page 1', 'Page 2']);
  assert.match(chunks[1].text, /Scanned moisture table/);
  next();
  assert.equal((await library.add('scans/text.pdf', pdf('A normal page with enough text of its own to be read without any help'))).scanned, false);
  assert.equal(fake.requests.length, 0);
});

test('says how many pages could not be read, and tries again on the next upload', async () => {
  const file = mixedPdf(picture('a'), picture('b'));
  next('First scanned page', 'FAIL');
  const first = await library.add('scans/partly.pdf', file);
  assert.deepEqual([first.status, first.unreadPages], ['ready', 1]);
  next('First scanned page', 'Second scanned page');
  const second = await library.add('scans/partly.pdf', file);
  assert.deepEqual([second.outcome, second.unreadPages, second.id], ['reread', 0, first.id]);
  next();
  assert.equal((await library.add('scans/partly.pdf', file)).outcome, 'unchanged');
  assert.equal(fake.requests.length, 0);
});

test('reads files that were stored before picture reading was turned on', async () => {
  assert.equal((await plain.add('scans/old.png', png)).status, 'unsupported');
  assert.equal((await plain.add('scans/old.png', png)).outcome, 'unchanged');
  next('Oldscan words');
  assert.equal((await library.add('scans/old.png', png)).outcome, 'reread');
  assert.equal((await library.search('oldscan')).length, 1);
});

test('handles pictures without text and damaged pictures', async () => {
  next('NO TEXT');
  assert.equal((await library.add('scans/photo.png', png)).status, 'no_text');
  next();
  assert.equal((await library.add('scans/damaged.png', Buffer.from('not a picture'))).status, 'failed');
  assert.equal(fake.requests.length, 0);
});

test('stops reading when time runs out and reports the rest as unread', async () => {
  next();
  const doc = await library.add('scans/slow.pdf', mixedPdf(picture('a'), picture('b')), AbortSignal.abort());
  assert.deepEqual([doc.status, doc.unreadPages], ['no_text', 2]);
});
