// Runs the Vercel entry point the way Vercel would: several instances sharing
// one database, and request bodies over 4.5 MB refused.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createHostedHandler } from '../server/hosted.js';
import { createLock } from '../server/lock.js';
import { originalUrl } from '../server/original-url.js';
import { startFakeOpenAI } from './fake-openai.js';
import { docx, pdf } from './synthetic.js';

const HOST = 'repoans-test.vercel.app';
const VERCEL_BODY_LIMIT = 4.5 * 1000 * 1000;
const PART = 4 * 1024 * 1024;
const code = randomBytes(24).toString('hex');
const logs = [];
const realError = console.error;
let mongo, fake, env, servers, cookie;

function serve(handler) {
  const server = http.createServer((req, res) => {
    if (Number(req.headers['content-length'] ?? 0) > VERCEL_BODY_LIMIT) return res.writeHead(413).end('FUNCTION_PAYLOAD_TOO_LARGE');
    return handler(req, res);
  });
  server.closeDatabase = handler.close;
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server)); });
}

// fetch() cannot set Host, so requests go through node:http.
function call(url, { method = 'GET', headers = {}, body, instance = 0, host = HOST, signedIn = true } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(body);
    const req = http.request({
      port: servers[instance].address().port, host: '127.0.0.1', path: url, method,
      headers: { host, 'x-crepo': '1', ...(signedIn && cookie ? { cookie } : {}), ...(data ? { 'content-length': data.length } : {}), ...headers },
    }, async (res) => {
      const parts = [];
      try {
        for await (const part of res) parts.push(part);
      } catch (error) {
        return reject(error);
      }
      const buffer = Buffer.concat(parts);
      return resolve({ status: res.statusCode, headers: res.headers, buffer, json: () => JSON.parse(buffer.toString()) });
    });
    req.on('error', reject);
    req.end(data);
  });
}
const postJson = (url, body, options) => call(url, { method: 'POST', body: JSON.stringify(body), ...options, headers: { 'content-type': 'application/json', ...options?.headers } });
const upload = (filePath, body, options) => call('/api/files', { method: 'POST', body, ...options, headers: { 'x-file-path': encodeURIComponent(filePath) } });

async function uploadInParts(filePath, body) {
  const id = randomUUID();
  const total = Math.ceil(body.length / PART);
  for (let i = 0; i < total; i += 1) {
    const res = await call(`/api/uploads/${id}/${i}`, { method: 'PUT', body: body.subarray(i * PART, (i + 1) * PART), instance: i % 2, headers: { 'x-upload-parts': String(total) } });
    assert.equal(res.status, 204);
  }
  return call('/api/files', { method: 'POST', headers: { 'x-file-path': encodeURIComponent(filePath), 'x-upload-id': id, 'x-upload-parts': String(total) } });
}

before(async () => {
  console.error = (...args) => logs.push(args.join(' '));
  mongo = await MongoMemoryServer.create();
  fake = await startFakeOpenAI();
  env = { MONGODB_URI: mongo.getUri(), ACCESS_CODE: code, VERCEL_URL: HOST, OPENAI_API_KEY: '<TEST_KEY>', OPENAI_BASE_URL: fake.url };
  servers = await Promise.all([0, 1].map(() => serve(createHostedHandler(env))));
});
after(async () => {
  console.error = realError;
  servers.forEach((server) => { server.close(); server.closeAllConnections(); });
  await Promise.all(servers.map((server) => server.closeDatabase()));
  fake.close();
  await mongo.stop();
});

test('refuses every request without a sign-in', async () => {
  for (const [method, url] of [['GET', '/api/documents'], ['GET', '/api/settings'], ['POST', '/api/search'], ['POST', '/api/chat'], ['POST', '/api/files'],
    ['PUT', `/api/uploads/${randomUUID()}/0`], ['GET', `/api/documents/${'a'.repeat(24)}/file`], ['DELETE', `/api/documents/${'a'.repeat(24)}`]]) {
    assert.equal((await call(url, { method, signedIn: false })).status, 401, `${method} ${url}`);
  }
});

test('signs in with the access code only, and signs out', async () => {
  assert.equal((await postJson('/api/session', { code: 'wrong' })).status, 401);
  assert.equal((await postJson('/api/session', {})).status, 400);
  const res = await postJson('/api/session', { code });
  assert.equal(res.status, 204);
  const [set] = res.headers['set-cookie'];
  for (const flag of ['__Host-', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(set.includes(flag), flag);
  assert.ok(!set.includes(code));
  [cookie] = set.split(';');
  assert.equal((await call('/api/documents')).status, 200);
  assert.equal((await call('/api/documents', { instance: 1 })).status, 200);
  assert.equal((await call('/api/documents', { signedIn: false, headers: { cookie: `${cookie}x` } })).status, 401);
  const [expires, signature] = cookie.split('=')[1].split('.');
  const later = `${cookie.split('=')[0]}=${Number(expires) + 1000}.${signature}`;
  assert.equal((await call('/api/documents', { signedIn: false, headers: { cookie: later } })).status, 401);
  assert.match((await call('/api/session', { method: 'DELETE' })).headers['set-cookie'][0], /Max-Age=0|Expires=Thu, 01 Jan 1970/);
});

test('refuses unknown hosts and requests from other sites', async () => {
  assert.equal((await call('/api/documents', { host: 'evil.example' })).status, 403);
  assert.equal((await upload('a.txt', 'x', { headers: {} }).then(() => call('/api/files', { method: 'POST', body: 'x', headers: { 'x-crepo': '0' } }))).status, 403);
});

test('does not start without a database and a long access code', async () => {
  for (const change of [{ MONGODB_URI: '' }, { ACCESS_CODE: '' }, { ACCESS_CODE: 'short' }]) {
    const server = await serve(createHostedHandler({ ...env, ...change }));
    const saved = servers;
    servers = [server];
    const res = await call('/api/documents');
    servers = saved;
    server.close();
    assert.equal(res.status, 503);
    assert.ok(!res.buffer.toString().includes('MONGODB_URI'));
  }
});

test('keeps files after an instance is replaced, and reads PDF and Word', async () => {
  assert.equal((await upload('Synthetic/9001/report.pdf', pdf('Synthetic study 9001 measured glow'))).json().files[0].status, 'ready');
  await upload('Synthetic/claims.docx', docx('Made-up claim', 'Study 9001'));
  const fresh = await serve(createHostedHandler(env));
  servers.push(fresh);
  const { results } = (await postJson('/api/search', { query: 'glow' }, { instance: 2 })).json();
  assert.equal(results[0].path, 'Synthetic/9001/report.pdf');
  const file = await call(`/api/documents/${results[0].documentId}/file`, { instance: 2 });
  assert.deepEqual(file.buffer, pdf('Synthetic study 9001 measured glow'));
  assert.equal(file.headers['cache-control'], 'private, no-store');
});

test('takes files over the Vercel request limit in parts', async () => {
  const big = randomBytes(9 * 1024 * 1024);
  assert.equal((await upload('big.bin', big)).status, 413);
  const { files: [saved] } = (await uploadInParts('big.bin', big)).json();
  assert.equal(saved.size, big.length);
  assert.deepEqual((await call(`/api/documents/${saved.id}/file`)).buffer, big);
  const zip = Buffer.from(zipSync({ 'Pack/notes.txt': strToU8('zipword'), 'Pack/filler.bin': randomBytes(5 * 1024 * 1024) }, { level: 0 }));
  assert.deepEqual((await uploadInParts('Pack.zip', zip)).json().files.map((f) => f.path), ['Pack/notes.txt', 'Pack/filler.bin']);
  const client = await MongoClient.connect(env.MONGODB_URI);
  assert.equal(await client.db('crepo').collection('uploadParts').countDocuments(), 0);
  await client.close();
});

test('refuses incomplete and oversized uploads in parts', async () => {
  const id = randomUUID();
  await call(`/api/uploads/${id}/0`, { method: 'PUT', body: 'one', headers: { 'x-upload-parts': '2' } });
  assert.equal((await call('/api/files', { method: 'POST', headers: { 'x-file-path': 'x.txt', 'x-upload-id': id, 'x-upload-parts': '2' } })).status, 400);
  assert.equal((await call(`/api/uploads/${id}/0`, { method: 'PUT', body: 'one', headers: { 'x-upload-parts': '9999' } })).status, 413);
  assert.equal((await call('/api/uploads/not-an-id/0', { method: 'PUT', body: 'x', headers: { 'x-upload-parts': '1' } })).status, 400);
});

test('two instances can change the same files at once', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => upload(`race/${i % 3}.txt`, `body ${i % 2}`, { instance: i % 2 })));
  assert.ok(all.every((res) => res.status === 200));
  const docs = (await call('/api/documents')).json().documents.filter((d) => d.folder === 'race');
  assert.equal(docs.length, 3);
  for (const doc of docs) assert.match((await call(`/api/documents/${doc.id}/file`)).buffer.toString(), /^body [01]$/);
});

test('a lock left by a crashed instance expires, and a slow one is kept', async () => {
  const client = await MongoClient.connect(env.MONGODB_URI);
  const db = client.db('locktest');
  const options = { leaseMs: 400, retryMs: 20 };
  const [a, b] = await Promise.all([createLock(db, options), createLock(db, options)]);
  const order = [];
  const slow = a(async () => { await new Promise((r) => { setTimeout(r, 1200); }); order.push('a'); });
  await new Promise((r) => { setTimeout(r, 100); });
  await Promise.all([slow, b(async () => { order.push('b'); })]);
  assert.deepEqual(order, ['a', 'b']);
  await db.collection('locks').updateOne({ _id: 'library' }, { $set: { owner: 'crashed', expiresAt: new Date(Date.now() + 300) } });
  await b(async () => { order.push('after'); });
  assert.equal(order.at(-1), 'after');
  await client.close();
});

test('sends the AI service only the chat, matching passages and file paths', async () => {
  await upload('Private/unrelated.txt', 'unmatchedsecret text');
  await upload('Synthetic/radiance.txt', 'Radiance was higher at week 4 in made-up data.');
  fake.requests.length = 0;
  const res = await postJson('/api/chat', { messages: [{ role: 'user', content: 'Is it radiant?' }] });
  assert.match(res.buffer.toString(), /"type":"text"/);
  const sent = JSON.stringify(fake.requests);
  assert.match(sent, /Radiance was higher at week 4/);
  assert.match(sent, /Synthetic\/radiance\.txt/);
  assert.ok(!sent.includes('unmatchedsecret'));
  assert.ok(fake.requests.every((r) => r.store === false));
  assert.ok(![code, HOST, mongo.getUri()].some((value) => sent.includes(value)));
});

test('a download that breaks off logs no details', async () => {
  const { files: [saved] } = (await upload('Hidden name/gone.txt', 'gone')).json();
  const client = await MongoClient.connect(env.MONGODB_URI);
  await client.db('crepo').collection('files.chunks').deleteMany({ files_id: saved.sha256 });
  await client.close();
  const before = logs.length;
  await assert.rejects(call(`/api/documents/${saved.id}/file`));
  const text = logs.slice(before).join('\n');
  assert.ok(!text.includes(saved.sha256) && !text.includes('Hidden name') && !text.includes(' at '), text);
});

test('logs no file names, secrets or document text', async () => {
  assert.equal((await upload('Confidential name/broken.docx', 'broken')).json().files[0].status, 'failed');
  const text = logs.join('\n');
  assert.ok(text.length > 0);
  assert.ok(![code, 'Confidential name', 'made-up', mongo.getUri()].some((value) => text.includes(value)));
});

test('finds the requested address whether or not Vercel rewrites it', () => {
  for (const url of ['/api/documents/a1/file?download=1', '/api/documents/a1/file?download=1&__path=documents/a1/file', '/api?download=1&__path=documents%2Fa1%2Ffile', '/api/index?__path=documents&__path=a1&__path=file&download=1']) {
    assert.equal(originalUrl(url), '/api/documents/a1/file?download=1');
  }
  assert.equal(originalUrl('/api?__path=session'), '/api/session');
  assert.equal(originalUrl('//'), '//');
});

test('vercel.json gives the pages the same security headers as the app', async () => {
  const config = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url)));
  const { headers } = await call('/api/settings');
  for (const { key, value } of config.headers.find((h) => h.source === '/(.*)').headers) {
    if (key !== 'X-Robots-Tag') assert.equal(headers[key.toLowerCase()], value, key);
  }
});
