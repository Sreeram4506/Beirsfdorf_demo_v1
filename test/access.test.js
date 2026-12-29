import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mock, test } from 'node:test';
import express from 'express';
import { signIn } from '../server/access.js';

const code = '1234';

async function withApp(work) {
  const app = express().use(signIn({ code, secret: 'server-only' }));
  app.get('/api/private', (req, res) => res.send('ok'));
  const server = app.listen(0);
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const enter = (guess) => fetch(`${url}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: guess }) });
  const open = async (cookie) => (await fetch(`${url}/api/private`, { headers: { cookie } })).status;
  try {
    await work({ enter, open });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test('pauses sign-in after 10 wrong codes, even for the right one, for 15 minutes', () => withApp(async ({ enter, open }) => {
  const cookie = (await enter(code)).headers.get('set-cookie').split(';')[0];
  for (let i = 0; i < 10; i += 1) assert.equal((await enter('0000')).status, 401);
  assert.equal((await enter(code)).status, 429);
  assert.equal(await open(cookie), 200);
  const later = Date.now() + 15 * 60 * 1000 + 1;
  mock.method(Date, 'now', () => later);
  try {
    assert.equal((await enter(code)).status, 204);
  } finally {
    mock.restoreAll();
  }
}));

test('knowing the code is not enough to forge a session', () => withApp(async ({ open }) => {
  const expires = String(Date.now() + 60_000);
  const signature = createHmac('sha256', code).update(`session:${expires}`).digest('hex');
  assert.equal(await open(`__Host-repoans=${expires}.${signature}`), 401);
}));
