import assert from 'node:assert/strict';
import { test } from 'node:test';
import OpenAI from 'openai';
import { answer, describeError, publicSettings, readSettings } from '../server/chat.js';
import { startFakeOpenAI } from './fake-openai.js';

const hit = { chunkId: 'c1', documentId: 'd1', name: '0111.txt', path: 'Studies/0111.txt', label: 'Page 2', text: 'Radiance was higher at week 4.', status: 'ready' };

test('searches the library, then streams an answer with numbered sources', async () => {
  const fake = await startFakeOpenAI();
  try {
    const events = [];
    const queries = [];
    const library = { search: async (query) => { queries.push(query); return [hit]; }, list: async () => [] };
    await answer({
      library, messages: [{ role: 'user', content: 'Is it radiant?' }], onEvent: (e) => events.push(e),
      settings: readSettings({ OPENAI_API_KEY: '<TEST_KEY>', OPENAI_BASE_URL: fake.url }),
    });
    assert.deepEqual(queries, ['radiance week']);
    const { text, status, ...source } = hit;
    assert.deepEqual(events.find((e) => e.type === 'sources').sources, [{ number: 1, ...source }]);
    assert.match(events.filter((e) => e.type === 'text').map((e) => e.text).join(''), /week 4 \[1\]/);
    assert.ok(!events.some((e) => e.type === 'error'));
    const [first, second] = fake.requests;
    assert.equal(first.store, false);
    assert.equal(second.input.find((i) => i.type === 'reasoning').encrypted_content, 'secret');
    assert.match(second.input.at(-1).output, /Radiance was higher/);
  } finally {
    fake.close();
  }
});

test('reads settings for OpenAI, a local model and no key', () => {
  assert.equal(publicSettings(readSettings({})).enabled, false);
  assert.equal(publicSettings(readSettings({ OPENAI_API_KEY: '<TEST_KEY>' })).enabled, true);
  const local = publicSettings(readSettings({ OPENAI_BASE_URL: 'http://localhost:11434/v1', OPENAI_MODEL: 'm' }));
  assert.deepEqual(local, { enabled: true });
});

test('explains common API problems in plain words', () => {
  const error = (status, body) => OpenAI.APIError.generate(status, { error: body }, undefined, new Headers());
  assert.match(describeError(error(401, { message: 'bad key' })), /not set up correctly/);
  assert.match(describeError(error(429, { message: 'quota', code: 'insufficient_quota' })), /usage limit/);
  assert.match(describeError(error(404, { message: 'no model' })), /not set up correctly/);
  for (const status of [401, 403, 404, 429, 500]) assert.doesNotMatch(describeError(error(status, {})), /OpenAI|\bAI\b/i);
});
