// The private version against a simulated Microsoft 365 and simulated models.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createAudit } from '../server/private/audit.js';
import { checkModelUrl, readPrivateConfig } from '../server/private/config.js';
import { createPrivateApp } from '../server/private/server.js';
import { CLIENT, TENANT, startFakeMicrosoft } from './fake-microsoft.js';
import { startFakeModels } from './fake-models.js';
import { mixedPdf, picture } from './synthetic.js';

const quiet = { log() {}, error() {} };
let mongo, client, ms, models, server, app, sync, db, auditLines, config;

const env = (extra = {}) => ({
  APP_URL: 'https://repoans.test', ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: CLIENT, ENTRA_CLIENT_SECRET: 'test-secret',
  SHAREPOINT_SITES: 'made-up.sharepoint.com:/sites/Clinical', MONGODB_URI: 'mongodb://db',
  ...Object.fromEntries(['LLM', 'VISION', 'EMBED', 'RERANK'].flatMap((name) => [[`${name}_URL`, models?.url ?? 'http://llm/v1'], [`${name}_MODEL`, name.toLowerCase()]])), ...extra,
});

// Sends a request as the browser would, with the app's own address as the host.
function send(method, path, { cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', method, path, headers: { host: 'repoans.test', 'x-crepo': '1', ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) } }, async (res) => {
      const parts = [];
      for await (const part of res) parts.push(part);
      const text = Buffer.concat(parts).toString();
      resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

const cookieFrom = (res, name) => res.headers['set-cookie']?.map((c) => c.split(';')[0]).find((c) => c.startsWith(name) && !c.endsWith('='));

async function startLogin(person) {
  const login = await send('GET', '/auth/login');
  return { cookie: cookieFrom(login, '__Host-repoans-login'), callback: ms.signInAt(login.headers.location, person), address: login.headers.location };
}

async function signIn(person) {
  const { cookie, callback } = await startLogin(person);
  const res = await send('GET', callback, { cookie });
  return { cookie: cookieFrom(res, '__Host-repoans-sso'), location: res.headers.location, res };
}

const search = async (cookie, query) => (await send('POST', '/api/search', { cookie, body: { query } })).json().results;
const names = async (cookie, query) => (await search(cookie, query)).map(({ name }) => name);
const list = async (cookie) => (await send('GET', '/api/documents', { cookie })).json().documents;

async function startApp() {
  auditLines = [];
  ({ app, sync } = await createPrivateApp({ config, db, audit: createAudit((line) => auditLines.push(line)), addresses: { loginUrl: ms.url, graphUrl: ms.url }, log: quiet }));
  server?.close();
  server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
}

before(async () => {
  [mongo, models] = await Promise.all([MongoMemoryServer.create(), startFakeModels()]);
  client = await new MongoClient(mongo.getUri()).connect();
  config = readPrivateConfig(env());
});
after(async () => {
  server?.close();
  ms?.close();
  models.close();
  await client.close();
  await mongo.stop();
});
beforeEach(async () => {
  ms?.close();
  ms = await startFakeMicrosoft();
  db = client.db(`t${Math.random().toString(36).slice(2)}`);
  models.requests.length = 0;
  Object.assign(models.state, { rerankFails: false });
  ms.addPerson('ana');
  ms.addPerson('ben');
  ms.addPerson('visitor', []);
  ms.addFolder('f1', 'Studies');
  ms.addFolder('f2', '0111', 'f1');
  ms.addFile('open', 'Report 0111.txt', 'f2', 'Study 0111. Radiance improved at week 4.', 'ana', 'ben');
  ms.addFile('secret', 'Secret radiance plan.txt', 'f1', 'Radiance budget for the secret launch.', 'ana');
  await startApp();
  await sync.run();
});

test('signs people in with Microsoft and keeps tokens out of the browser', async () => {
  const { address } = await startLogin('ana');
  const query = new URL(address).searchParams;
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.equal(query.get('redirect_uri'), 'https://repoans.test/auth/callback');
  const { cookie, location, res } = await signIn('ana');
  assert.equal(location, '/');
  assert.match(res.headers['set-cookie'].join(), /HttpOnly; Secure; SameSite=Lax/);
  assert.doesNotMatch(res.headers['set-cookie'].join(), /ana/);
  assert.deepEqual((await send('GET', '/api/settings', { cookie })).json(), { enabled: true, fromSharePoint: true, canSignOut: true });
  assert.equal((await send('DELETE', '/api/session', { cookie })).status, 204);
  assert.equal((await send('GET', '/api/documents', { cookie })).status, 401);
});

test('refuses everything without a sign-in, and people without the role', async () => {
  for (const [method, path] of [['GET', '/api/documents'], ['POST', '/api/search'], ['POST', '/api/chat'], ['GET', '/api/settings'], ['GET', `/api/documents/${'a'.repeat(24)}/file`]]) {
    const res = await send(method, path, { body: method === 'POST' ? { query: 'x' } : undefined });
    assert.equal(res.status, 401, path);
    assert.equal(res.json().signInUrl, '/auth/login');
  }
  const { cookie, location } = await signIn('visitor');
  assert.equal(location, '/?signin=no-access');
  assert.equal(cookie, undefined);
});

test('refuses a sign-in started elsewhere or with the wrong details', async () => {
  const mine = await startLogin('ana');
  const other = await startLogin('ben');
  assert.equal((await send('GET', other.callback, { cookie: mine.cookie })).headers.location, '/?signin=failed');
  assert.equal((await send('GET', mine.callback)).headers.location, '/?signin=failed');
  ms.state.badNonce = true;
  assert.equal((await signIn('ana')).location, '/?signin=failed');
});

test('signs someone out when Microsoft stops renewing their access', async () => {
  ms.state.tokenSeconds = 1;
  const { cookie } = await signIn('ana');
  assert.equal((await list(cookie)).length, 2);
  const again = (await signIn('ben')).cookie;
  ms.state.refuseRefresh = true;
  assert.equal((await send('POST', '/api/search', { cookie: again, body: { query: 'radiance' } })).status, 401);
  assert.equal((await send('GET', '/api/settings', { cookie: again })).status, 401);
});

test('shows each person only the files SharePoint lets them open', async () => {
  const [ana, ben] = [(await signIn('ana')).cookie, (await signIn('ben')).cookie];
  assert.deepEqual((await list(ana)).map(({ path }) => path), ['Clinical/Documents/Studies/0111/Report 0111.txt', 'Clinical/Documents/Studies/Secret radiance plan.txt']);
  assert.deepEqual((await list(ben)).map(({ name }) => name), ['Report 0111.txt']);
  assert.ok((await names(ana, 'secret radiance')).includes('Secret radiance plan.txt'));
  models.requests.length = 0;
  assert.deepEqual(await names(ben, 'secret radiance'), ['Report 0111.txt']);
  assert.doesNotMatch(JSON.stringify(models.requests.filter(({ path }) => path === '/v1/rerank')), /secret launch/i);
  const secret = (await list(ana)).find(({ name }) => name.startsWith('Secret')).id;
  assert.equal((await send('GET', `/api/documents/${secret}`, { cookie: ana })).status, 200);
  for (const path of [`/api/documents/${secret}`, `/api/documents/${secret}/file`]) assert.equal((await send('GET', path, { cookie: ben })).status, 404);
});

test('never gives the model text from a file the person cannot open', async () => {
  const { cookie } = await signIn('ben');
  const res = await send('POST', '/api/chat', { cookie, body: { messages: [{ role: 'user', content: 'What is glowing?' }] } });
  const events = res.text.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events.filter(({ type }) => type === 'text').map(({ text }) => text).join(''), 'Radiance improved [1].');
  assert.equal(events.find(({ type }) => type === 'sources').sources[0].name, 'Report 0111.txt');
  const asked = models.requests.filter(({ path }) => path === '/v1/chat/completions').map(({ body }) => body);
  assert.deepEqual(asked.map(({ tool_choice }) => tool_choice), ['required', 'auto']);
  assert.doesNotMatch(JSON.stringify(asked), /secret/i);
});

test('stops showing a file as soon as SharePoint access is taken away', async () => {
  const { cookie } = await signIn('ben');
  const [{ documentId }] = await search(cookie, 'radiance');
  ms.state.access.get('open').delete('ben');
  assert.deepEqual(await search(cookie, 'radiance'), []);
  assert.equal((await send('GET', `/api/documents/${documentId}`, { cookie })).status, 404);
});

test('finds files someone can open even when many better matches are hidden', async () => {
  for (let i = 0; i < 100; i += 1) ms.addFile(`h${i}`, `Radiance ${i}.txt`, 'f1', 'Radiance radiance radiance.', 'ana');
  await sync.run();
  assert.deepEqual(await names((await signIn('ben')).cookie, 'radiance'), ['Report 0111.txt']);
});

test('finds passages by meaning and puts the best one first', async () => {
  ms.addFile('best', 'Summary.txt', 'f1', 'Conclusion: brighter skin.', 'ana');
  await sync.run();
  const { cookie } = await signIn('ana');
  assert.equal((await names(cookie, 'glow'))[0], 'Summary.txt');
  models.state.rerankFails = true;
  assert.equal((await names(cookie, 'glow')).length, 3);
});

test('follows changed, renamed, moved and deleted files', async () => {
  const { cookie } = await signIn('ana');
  const paths = async () => (await db.collection('sp_documents').find().sort({ path: 1 }).toArray()).map(({ path }) => path);
  ms.addFolder('f2', '0111 final', 'f1');
  ms.addFile('secret', 'Hydration.txt', 'f2', 'Moisture rose for 48 hours.', 'ana');
  await sync.run();
  assert.deepEqual(await paths(), ['Clinical/Documents/Studies/0111 final/Hydration.txt', 'Clinical/Documents/Studies/0111 final/Report 0111.txt']);
  assert.equal((await names(cookie, 'moisture'))[0], 'Hydration.txt');
  assert.ok(!(await search(cookie, 'secret launch')).some(({ text }) => /secret/i.test(text)));
  assert.ok((await names(cookie, 'final')).includes('Report 0111.txt'));
  ms.remove('secret');
  await sync.run();
  assert.equal((await paths()).length, 1);
  assert.equal(await db.collection('sp_chunks').countDocuments(), 1);
});

test('only reads files again when they change', async () => {
  const downloads = () => ms.state.requests.filter((line) => line.endsWith('/content')).length;
  const first = downloads();
  await sync.run();
  ms.addFolder('f1', 'Studies renamed');
  await sync.run();
  assert.equal(downloads(), first);
});

test('starts over when SharePoint forgets where the last sync ended', async () => {
  ms.state.items.delete('secret'); // Deleted, but never reported.
  ms.state.expired = true;
  await sync.run();
  assert.deepEqual((await db.collection('sp_documents').find().toArray()).map(({ name }) => name), ['Report 0111.txt']);
});

test('tries a failed file again and keeps the older text until then', async () => {
  const { cookie } = await signIn('ana');
  ms.addFile('open', 'Report 0111.txt', 'f2', 'Study 0111. Hydration improved.', 'ana');
  ms.state.failDownload.add('open');
  await sync.run();
  assert.match((await search(cookie, '0111'))[0].text, /Radiance improved/);
  ms.state.failDownload.clear();
  await sync.run();
  assert.match((await search(cookie, '0111'))[0].text, /Hydration improved/);
});

test('removes a site from the index when it leaves the settings', async () => {
  config = { ...config, sites: [] };
  await startApp();
  await sync.run();
  config = readPrivateConfig(env());
  for (const name of ['sp_documents', 'sp_chunks', 'sp_folders', 'sp_drives']) assert.equal(await db.collection(name).countDocuments(), 0, name);
});

test('reads scans with the private vision model and marks them', async () => {
  ms.addFile('scan', 'Scan.pdf', 'f1', mixedPdf(picture('Table 9')), 'ana');
  await sync.run();
  const [hit] = await search((await signIn('ana')).cookie, '9003');
  assert.equal(hit.text, 'Table 9 Study 9003 redness 1.25');
  assert.equal(hit.scanned, true);
});

test('keeps the index after a restart and renews it for another embedding model', async () => {
  await startApp();
  assert.ok((await names((await signIn('ana')).cookie, 'glow')).length > 0);
  config = { ...config, embed: { ...config.embed, model: 'newer' } };
  await startApp();
  await sync.run();
  config = readPrivateConfig(env());
  assert.equal(await db.collection('sp_documents').countDocuments({ embedModel: 'newer' }), 2);
});

test('fetches downloads from SharePoint as the person, without leaking their token', async () => {
  const { cookie } = await signIn('ben');
  const [{ documentId }] = await search(cookie, 'radiance');
  const res = await send('GET', `/api/documents/${documentId}/file?download=1`, { cookie });
  assert.match(res.text, /Radiance improved/);
  assert.match(res.headers['content-disposition'], /attachment/);
  assert.equal(ms.state.strayDownloadAuth, 0);
  assert.deepEqual((await db.listCollections().toArray()).map(({ name }) => name).filter((name) => name.startsWith('files')), []);
});

test('cannot upload or delete, and waits when SharePoint is busy', async () => {
  const { cookie } = await signIn('ana');
  const [{ id }] = await list(cookie);
  assert.equal((await send('DELETE', `/api/documents/${id}`, { cookie })).status, 404);
  assert.equal((await send('POST', '/api/files', { cookie, body: {} })).status, 404);
  ms.state.busy = 2;
  assert.ok((await search(cookie, 'radiance')).length > 0);
  ms.state.busy = 5;
  const res = await send('POST', '/api/search', { cookie, body: { query: 'radiance' } });
  assert.equal(res.status, 502);
  assert.match(res.json().error, /SharePoint could not be reached/);
});

test('audits who did what without questions, names or text', async () => {
  const { cookie } = await signIn('ana');
  const [{ documentId }] = await search(cookie, 'secret radiance');
  await send('GET', `/api/documents/${documentId}`, { cookie });
  const entries = auditLines.map((line) => JSON.parse(line));
  assert.deepEqual(entries.map(({ user, action }) => [user, action]), [['ana', 'sign_in'], ['ana', 'search'], ['ana', 'open']]);
  assert.doesNotMatch(auditLines.join(''), /radiance|\.txt|secret/i);
});

test('refuses to start with public AI addresses or missing settings', () => {
  for (const url of ['https://api.openai.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1']) assert.throws(() => readPrivateConfig(env({ LLM_URL: url })), /LLM_URL is not a private address/);
  for (const url of ['http://llm:8000/v1', 'http://10.1.2.3/v1', 'http://[fd00::1]/v1', 'http://127.0.0.1/v1']) assert.ok(checkModelUrl('LLM_URL', url, []));
  assert.ok(readPrivateConfig(env({ LLM_URL: 'https://ai.company.example/v1', APPROVED_AI_HOSTS: 'ai.company.example' })));
  assert.throws(() => readPrivateConfig(env({ ENTRA_CLIENT_SECRET: '', APP_URL: 'http://plain.test' })), (error) => /APP_URL/.test(error.message) && /ENTRA_CLIENT_SECRET/.test(error.message) && !/plain/.test(error.message));
});
