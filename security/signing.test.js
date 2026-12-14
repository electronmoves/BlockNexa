'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { signingConfigError, createSigningContext } = require('./signing');
const legacy = 'test-legacy-short';
const v2 = 'ab'.repeat(32); // fixture, never use as a real key
const ring = ['fixture-ring-one', 'fixture-ring-two'];
const oldSeal = (payload, k) => crypto.createHmac('sha256', legacy + ':' + k).update(payload).digest('hex');

test('production validation retains strong-secret requirement and rejects invalid rotation', () => {
  assert.ok(signingConfigError(legacy, ''));
  assert.ok(signingConfigError('', v2));
  assert.ok(signingConfigError(legacy, 'bad'));
  assert.ok(signingConfigError(v2, v2));
  assert.equal(signingConfigError(legacy, v2), null);
  assert.equal(signingConfigError('x'.repeat(32), ''), null);
  assert.throws(() => createSigningContext(legacy, 'bad', ring));
});

test('legacy seals remain verifiable after rotation; new writes use a distinct key', () => {
  const ctx = createSigningContext(legacy, v2, ring);
  const payload = 'buy-seal-v3:fixture:1:upi:shop@bank:200000:20000000:123';
  const old = oldSeal(payload, ring[1]);
  assert.equal(ctx.findRingSlot(payload, old), 2);
  const fresh = ctx.signWithRing(payload);
  assert.equal(fresh.length, 64);
  assert.ok(ctx.verifyWithRing(payload, fresh));
  assert.ok(ring.every(k => fresh !== oldSeal(payload, k)));
  assert.equal(ctx.verifyWithRing(payload + ':tampered', old), false);
  assert.equal(ctx.verifyWithRing(payload + ':tampered', fresh), false);
  assert.equal(ctx.verifyWithRing(payload, null), false);
  assert.equal(createSigningContext(legacy, '', ring).verifyWithRing(payload, fresh), false);
});

test('mixed-generation ledger chain and signed head verify without rewriting history', () => {
  const ctx = createSigningContext(legacy, v2, ring);
  const p1 = 'ledger-v2:GENESIS:1:1:buy_credit:10000000:100';
  const s1 = oldSeal(p1, ring[0]);
  const p2 = `ledger-v2:${s1}:1:2:withdraw_hold:-2000000:200`;
  const s2 = ctx.signWithRing(p2);
  const head = `ledger-head-v1:1:2:2:${s2}:8000000`;
  const headSig = ctx.signWithRing(head);
  assert.ok(ctx.verifyWithRing(p1, s1));
  assert.ok(ctx.verifyWithRing(p2, s2));
  assert.ok(ctx.verifyWithRing(head, headSig));
  assert.equal(ctx.verifyWithRing(head.replace('8000000', '9000000'), headSig), false);
});

test('general HMAC moves to v2 and missing ring cannot sign or verify', () => {
  const prev = createSigningContext(legacy, '', ring);
  const ctx = createSigningContext(legacy, v2, ring);
  assert.equal(prev.hmac('fixture'), crypto.createHmac('sha256', legacy).update('fixture').digest('hex'));
  assert.notEqual(ctx.hmac('fixture'), prev.hmac('fixture'));
  const empty = createSigningContext(legacy, v2, []);
  assert.equal(empty.signWithRing('fixture'), null);
  assert.equal(empty.verifyWithRing('fixture', '0'.repeat(64)), false);
});
