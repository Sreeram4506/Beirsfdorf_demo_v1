import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { createApp } from '../server/app.js';
import { toChunks } from '../server/extract.js';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { connect } from '../server/database.js';
import { openLibrary, searchTerms } from '../server/library.js';
import { cleanPath } from '../server/paths.js';

let mongo, database, library, server, base;
const settings = { apiKey: '<TEST_KEY>', model: 'test-model', host: 'api.openai.com', isLocal: false };
const quietAnswer = async ({ messages, onEvent }) => onEvent({ type: 'text', text: `echo ${messages.at(-1).content}` });

before(async () => {
  mongo = await MongoMemoryServer.create();
  database = await connect({ uri: mongo.getUri() });
  library = await openLibrary(database.db);
  server = createApp({ library, answerChat: quietAnswer, settings }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); server.closeAllConnections(); await database.close(); await mongo.stop(); });

const call = (url, options = {}) => fetch(base + url, { ...options, headers: { 'x-crepo': '1', ...options.headers } });
const upload = async (filePath, body) => {
  const res = await call('/api/files', { method: 'POST', body, headers: { 'x-file-path': encodeURIComponent(filePath) } });
  return { status: res.status, ...(await res.json()) };
};
const search = async (query) => (await (await call('/api/search', {
  method: 'POST', body: JSON.stringify({ query }), headers: { 'content-type': 'application/json' },
})).json()).results;
// Minimal Word file with one table row.
const docx = (...cells) => zipSync({
  '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
  'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr>${
    cells.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr></w:tbl></w:body></w:document>`),
});

test('stores a file in its folder and finds it by content, name and folder', async () => {
  const { files } = await upload('Studies/0126/report.txt', 'Hydration improved after four weeks.');
  assert.equal(files[0].outcome, 'added');
  assert.equal(files[0].folder, 'Studies/0126');
  for (const q of ['hydration', 'report', '0126', 'Was hydration improved?']) {
    assert.equal((await search(q))[0]?.path, 'Studies/0126/report.txt', q);
  }
});

test('finds words joined by underscores in file names', async () => {
  await upload('Reports/Final_Report_Serum-0733_v2.txt', 'body');
  assert.equal((await search('serum 0733'))[0]?.name, 'Final_Report_Serum-0733_v2.txt');
});

test('stores parallel uploads of identical files once', async () => {
  await Promise.all(Array.from({ length: 6 }, (_, i) => upload(`same/${i}.txt`, 'identical body')));
  const sha256 = (await library.list()).find((d) => d.path === 'same/0.txt').sha256;
  assert.equal((await library.list()).filter((d) => d.sha256 === sha256).length, 6);
  assert.equal(await database.db.collection('files.files').countDocuments({ _id: sha256 }), 1);
});

test('reports the AI settings without the key', async () => {
  const text = await (await call('/api/settings')).text();
  assert.deepEqual(JSON.parse(text), { enabled: true, model: 'test-model', host: 'api.openai.com', isLocal: false });
});

test('keeps a Word table row together', async () => {
  await upload('CSD/wash.docx', docx('Leaves Skin Radiant', 'Study 0111'));
  assert.match((await search('radiant'))[0].text, /Leaves Skin Radiant \| Study 0111/);
});

test('unpacks a SharePoint ZIP into its folders and skips junk', async () => {
  const single = zipSync({ 'Lotion/a.txt': strToU8('alpha'), 'Lotion/sub/b.txt': strToU8('beta'), '__MACOSX/x': strToU8('x') });
  assert.deepEqual((await upload('OneDrive_1.zip', single)).files.map((f) => f.path), ['Lotion/a.txt', 'Lotion/sub/b.txt']);
  const loose = zipSync({ 'c.txt': strToU8('gamma') });
  assert.equal((await upload('Loose.zip', loose)).files[0].path, 'Loose/c.txt');
  assert.equal((await upload('bad.zip', 'not a zip')).status, 400);
  assert.equal((await upload('evil.zip', zipSync({ 'x/../../e.txt': strToU8('e') }))).status, 400);
});

test('replaces changed files, ignores unchanged ones and reports copies', async () => {
  await upload('v/plan.txt', 'oldword');
  assert.equal((await upload('v/plan.txt', 'oldword')).files[0].outcome, 'unchanged');
  const { files } = await upload('v/plan.txt', 'newword');
  assert.equal(files[0].outcome, 'replaced');
  assert.equal((await search('oldword')).length, 0);
  await upload('w/copy.txt', 'newword');
  const doc = await (await call(`/api/documents/${files[0].id}`)).json();
  assert.deepEqual(doc.copies.map((c) => c.path), ['w/copy.txt']);
});

test('keeps files whose text cannot be read, and says so', async () => {
  assert.equal((await upload('old/legacy.doc', 'binary')).files[0].status, 'unsupported');
  assert.equal((await upload('old/broken.docx', 'broken')).files[0].status, 'failed');
  assert.equal((await upload('old/blank.txt', '')).files[0].status, 'no_text');
  assert.equal((await search('legacy'))[0].status, 'unsupported');
});

test('downloads and deletes a file, keeping content shared with a copy', async () => {
  const { files: [one] } = await upload('d/one.txt', 'shared body');
  const { files: [two] } = await upload('d/two.txt', 'shared body');
  assert.equal((await call(`/api/documents/${one.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await call(`/api/documents/${one.id}`)).status, 404);
  assert.equal((await call('/api/documents/1')).status, 400);
  const res = await call(`/api/documents/${two.id}/file?download=1`);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.equal(await res.text(), 'shared body');
});

test('never serves uploaded HTML as a page', async () => {
  const { files: [page] } = await upload('x/page.html', '<script>1</script>');
  const res = await call(`/api/documents/${page.id}/file`);
  assert.match(res.headers.get('content-disposition'), /attachment/);
});

test('rejects unsafe paths, foreign callers and bad input', async () => {
  assert.throws(() => cleanPath('a/../../b'));
  assert.equal((await upload('../x.txt', 'x')).status, 400);
  const plain = await fetch(`${base}/api/files`, { method: 'POST', body: 'x' });
  assert.equal(plain.status, 403);
  const status = await new Promise((resolve) => {
    http.get(`${base}/api/documents`, { headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); });
  });
  assert.equal(status, 403);
  const chat = (messages) => call('/api/chat', { method: 'POST', body: JSON.stringify({ messages }), headers: { 'content-type': 'application/json' } });
  assert.equal((await chat([])).status, 400);
  assert.equal((await chat([{ role: 'system', content: 'x' }])).status, 400);
  assert.equal(await (await chat([{ role: 'user', content: 'hi' }])).text(), '{"type":"text","text":"echo hi"}\n');
});

test('search survives odd input', async () => {
  assert.deepEqual(searchTerms('What is the radiance of "X"?'), ['radiance', 'x']);
  for (const q of ['"', 'AND OR NOT', '*', 'a^b (c)', 'crème, 50% (v/v)']) assert.ok(Array.isArray(await search(q)), q);
});

test('chunks long text without losing any', () => {
  const lines = Array.from({ length: 50 }, (_, i) => ({ label: '', text: `line ${i} ${'x'.repeat(90)}` }));
  const chunks = toChunks([...lines, { label: '', text: 'y'.repeat(5000) }]);
  assert.ok(chunks.every((c) => c.text.length <= 1200));
  assert.equal(chunks.map((c) => c.text).join('').replace(/\n/g, '').length, lines.reduce((n, l) => n + l.text.length, 5000));
});
