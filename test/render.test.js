// Starts the Render server as its own process, with only the settings Render would give it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server-core';

const ENTRY = fileURLToPath(new URL('../server/render.js', import.meta.url));
const HOST = 'repoans-test.onrender.com';
const code = randomBytes(32).toString('base64');
let mongo, port, child, output;

async function freePort() {
  const server = net.createServer().listen(0);
  await once(server, 'listening');
  const { port: found } = server.address();
  server.close();
  return found;
}

function run(env) {
  const started = spawn(process.execPath, [ENTRY], { env: { PATH: process.env.PATH, ...env } });
  const text = [];
  started.stdout.on('data', (part) => text.push(part));
  started.stderr.on('data', (part) => text.push(part));
  return { started, read: () => Buffer.concat(text).toString() };
}

function call(path, { method = 'GET', host = HOST, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host, 'x-crepo': '1', ...headers } }, async (res) => {
      const parts = [];
      for await (const part of res) parts.push(part);
      resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() });
    });
    req.on('error', reject);
    req.end(body);
  });
}

before(async () => {
  [mongo, port] = await Promise.all([MongoMemoryServer.create(), freePort()]);
  const { started, read } = run({ PORT: String(port), MONGODB_URI: mongo.getUri(), ACCESS_CODE: code, RENDER_EXTERNAL_HOSTNAME: HOST });
  child = started;
  output = read;
  while (!/is running/.test(read())) {
    assert.equal(child.exitCode, null, read());
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
});
after(async () => { child.kill('SIGKILL'); await mongo.stop(); });

test('answers health checks without a sign-in and shows nothing else', async () => {
  const res = await call('/healthz');
  assert.deepEqual([res.status, res.text], [200, 'ok']);
});

test('serves the pages, but data only after signing in', async () => {
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(page.headers['x-robots-tag'], 'noindex');
  assert.equal((await call('/api/documents')).status, 401);
  assert.equal((await call('/api/documents', { host: 'evil.example' })).status, 403);
  const signIn = await call('/api/session', { method: 'POST', body: JSON.stringify({ code }), headers: { 'content-type': 'application/json' } });
  const cookie = signIn.headers['set-cookie'][0].split(';')[0];
  assert.equal((await call('/api/documents', { headers: { cookie } })).status, 200);
  const tooLarge = await call('/api/files', { method: 'POST', body: Buffer.alloc(5 * 1024 * 1024), headers: { cookie, 'x-file-path': 'big.bin' } }).catch((error) => error);
  assert.ok(tooLarge.status === 413 || tooLarge.code === 'EPIPE' || tooLarge.code === 'ECONNRESET');
});

test('accepts a 4-digit code, but not one that is shorter', async () => {
  const good = { MONGODB_URI: mongo.getUri(), RENDER_EXTERNAL_HOSTNAME: HOST };
  const short = run({ ...good, PORT: '0', ACCESS_CODE: '123' });
  assert.equal((await once(short.started, 'close'))[0], 1);
  assert.match(short.read(), /ACCESS_CODE must have at least 4 characters/);

  const { started, read } = run({ ...good, PORT: '0', ACCESS_CODE: '1234' });
  while (!/is running/.test(read())) {
    assert.equal(started.exitCode, null, read());
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  started.kill('SIGTERM');
  await once(started, 'close');
});

test('refuses to start without a database or an access code, and says which', async () => {
  const good = { PORT: '0', MONGODB_URI: mongo.getUri(), ACCESS_CODE: code };
  for (const name of ['MONGODB_URI', 'ACCESS_CODE']) {
    const { started, read } = run({ ...good, [name]: '' });
    const [exitCode] = await once(started, 'close');
    assert.equal(exitCode, 1);
    assert.match(read(), new RegExp(name));
    assert.ok(!read().includes(code) && !read().includes(mongo.getUri()));
  }
});

test('render.yaml keeps secrets out and does not deploy by itself', () => {
  const yaml = fs.readFileSync(new URL('../render.yaml', import.meta.url), 'utf8');
  assert.match(yaml, /plan: free/);
  assert.match(yaml, /autoDeployTrigger: 'off'/);
  assert.match(yaml, /healthCheckPath: \/healthz/);
  for (const name of ['MONGODB_URI', 'OPENAI_API_KEY']) assert.match(yaml, new RegExp(`key: ${name}\\n\\s+sync: false`));
  assert.match(yaml, /key: ACCESS_CODE\n\s+generateValue: true/);
});

test('stops cleanly when Render replaces it', async () => {
  child.kill('SIGTERM');
  const [exitCode] = await once(child, 'exit');
  assert.equal(exitCode, 0, output());
  assert.ok(!output().includes(code));
});
