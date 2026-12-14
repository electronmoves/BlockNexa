'use strict';
const crypto = require('node:crypto');

// APP_SECRET remains the exact legacy key. APP_SECRET_V2 is a fresh 32-byte hex key.
// A v2 writer never emits legacy signatures; readers retain legacy verification.
function signingConfigError(legacy, v2) {
  if (!legacy) return 'APP_SECRET (existing signing secret required)';
  if (!v2) return legacy.length >= 32 ? null : 'APP_SECRET (32+ chars) or APP_SECRET_V2 (64 hex chars; retain APP_SECRET)';
  if (!/^[a-fA-F0-9]{64}$/.test(v2) || v2.toLowerCase() === legacy.toLowerCase()) {
    return 'APP_SECRET_V2 (independent 64 hex chars)';
  }
  return null;
}

function createSigningContext(legacy, v2, ring) {
  if (v2 && signingConfigError(legacy, v2)) throw new Error('Invalid APP_SECRET_V2 configuration');
  const active = v2 ? Buffer.from(v2, 'hex') : null;
  const mac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');
  const oldSeal = (payload, k) => mac(legacy + ':' + k, payload);
  const newSeal = (payload, k) => {
    const key = crypto.createHmac('sha256', active).update('blocknexa:seal:v2:' + k).digest();
    return mac(key, payload);
  };
  const hmac = x => active ? mac(active, 'blocknexa:app:v2:' + String(x)) : mac(legacy, String(x));
  const signWithRing = payload => {
    if (!ring.length) return null;
    const k = ring[crypto.randomInt(ring.length)];
    return active ? newSeal(payload, k) : oldSeal(payload, k);
  };
  const findRingSlot = (payload, sig) => {
    if (!ring.length || typeof sig !== 'string' || !/^[a-f0-9]{64}$/.test(sig)) return 0;
    const buf = Buffer.from(sig, 'hex');
    let slot = 0;
    for (let i = 0; i < ring.length; i++) {
      const oldMatch = crypto.timingSafeEqual(Buffer.from(oldSeal(payload, ring[i]), 'hex'), buf);
      const newMatch = active ? crypto.timingSafeEqual(Buffer.from(newSeal(payload, ring[i]), 'hex'), buf) : false;
      if (oldMatch || newMatch) slot = i + 1;
    }
    return slot;
  };
  return { hmac, signWithRing, findRingSlot, verifyWithRing: (payload, sig) => findRingSlot(payload, sig) > 0 };
}
module.exports = { signingConfigError, createSigningContext };
