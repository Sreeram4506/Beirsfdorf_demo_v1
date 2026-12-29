const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../src/data.js');
const { checkClaim, lookup } = require('../src/claim-check.js');

const run = (query, opts = {}) => lookup(registry, { query, ...opts });
const texts = (r) => r.results.map((x) => x.claim.text);
const verdict = (id) => checkClaim(registry, registry.claims.find((c) => c.id === id)).verdict;

test('gives each verdict for the matching evidence situation', () => {
  assert.equal(verdict('c1'), 'supported');
  assert.equal(verdict('c2'), 'partial');
  assert.equal(verdict('c3'), 'supported');
  assert.equal(verdict('c4'), 'review'); // suggested link, not approved
  assert.equal(verdict('c5'), 'review'); // draft report
  assert.equal(verdict('c6'), 'none');
});

test('does not count a study run on a different product', () => {
  const claim = registry.claims.find((c) => c.id === 'c7');
  const result = checkClaim(registry, claim);
  assert.equal(result.verdict, 'review');
  assert.match(result.evidence[0].issues.join(), /different product/);
});

test('recognises registered wording inside a question', () => {
  const r = run('What supports "Leaves Skin Radiant" on Imaginary Body Wash?');
  assert.deepEqual(texts(r), ['Leaves Skin Radiant']);
  assert.equal(r.results[0].match, 'exact');
});

test('marks reworded or strengthened claims as similar, not exact', () => {
  for (const q of ['glowing skin', 'Leaves skin radiant for 24 hours', 'does not leave skin radiant']) {
    for (const x of run(q).results) assert.equal(x.match, 'similar', q);
  }
  assert.deepEqual(texts(run('glowing skin')), ['Leaves Skin Radiant']);
});

test('returns nothing for a claim that is not registered', () => {
  assert.deepEqual(texts(run('Great for dry skin types')), []);
  assert.deepEqual(texts(run('reduces wrinkles')), []);
  assert.deepEqual(texts(run('???')), []);
});

test('looks up by study number, NART and product name', () => {
  assert.deepEqual(texts(run('Study 0126')), ['It gives me beautiful skin']);
  assert.equal(run('111111111111').results.length, 6);
  assert.equal(run('body wash').results.length, 6);
  assert.equal(run('9999').results.length, 0);
});

test('hides discontinued products by default but says so', () => {
  const hidden = run('0111');
  assert.equal(hidden.results.length, 1);
  assert.equal(hidden.hiddenCount, 1);
  assert.equal(run('0111', { includeDiscontinued: true }).results.length, 2);
});

test('registry links point to existing claims, studies and products', () => {
  const ids = (key) => new Set(registry[key].map((x) => x.id));
  for (const l of registry.links) {
    assert.ok(ids('claims').has(l.claimId));
    assert.ok(ids('studies').has(l.studyId));
  }
  for (const c of registry.claims) assert.ok(ids('products').has(c.productId));
});
