'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Execute the actual setStatus transaction body against an isolated in-memory
// SQLite database, with the same commit-on-return / rollback-on-throw semantics.
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const start = source.indexOf('const setStatus = db.transaction(');
const end = source.indexOf('\n// BN-01, BN-04, BN-05, BN-07:', start);
assert.ok(start >= 0 && end > start, 'Locate setStatus source');
const makeSetStatus = new Function('db', 'S', 'balance', 'addLedger', 'audit', 'now', 'signWithRing', 'buyMetaPayload', source.slice(start, end) + '\nreturn setStatus;');

function fixture(spent) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, uid TEXT);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, public_id TEXT, user_id INTEGER, type TEXT, status TEXT, payout_state TEXT, usdt_micro INTEGER, txid TEXT, utr TEXT, meta_sig TEXT, approval_note TEXT, fail_reason TEXT, updated_at INTEGER);
    CREATE TABLE claimed_utrs(utr TEXT, order_id INTEGER, user_id INTEGER, claimed_at INTEGER);
    CREATE TABLE ledger(user_id INTEGER, order_id INTEGER, type TEXT, usdt_micro INTEGER);
    INSERT INTO users VALUES(1,'TEST');
    INSERT INTO orders(id,public_id,user_id,type,status,usdt_micro,updated_at) VALUES(1,'BUY',1,'buy','success',10000000,100);
    INSERT INTO orders(id,public_id,user_id,type,status,payout_state,usdt_micro,updated_at) VALUES(2,'WD',1,'withdraw','pending','broadcasted',2000000,100);
    INSERT INTO ledger VALUES(1,1,'buy_credit',10000000);`);
  if (spent) sqlite.exec("INSERT INTO ledger VALUES(1,2,'withdraw_hold',-2000000)");
  const S = sql => sqlite.prepare(sql);
  const balance = uid => S('SELECT COALESCE(SUM(usdt_micro),0) AS total FROM ledger WHERE user_id=?').get(uid).total;
  const db = { transaction: fn => (...args) => {
    sqlite.exec('BEGIN');
    try { const value = fn(...args); sqlite.exec('COMMIT'); return value; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  } };
  const addLedger = (uid, oid, type, amount) => S('INSERT INTO ledger VALUES(?,?,?,?)').run(uid, oid, type, amount);
  const audit = () => {};
  const setStatus = makeSetStatus(db, S, balance, addLedger, audit, () => 200, () => { throw new Error('Unexpected signing'); }, () => '');
  return { sqlite, S, balance, setStatus };
}

test('rejected buy reversal leaves order, balance and ledger unchanged', () => {
  const f = fixture(true);
  try {
    const before = f.S('SELECT * FROM orders WHERE id=1').get();
    const ledger = f.S('SELECT * FROM ledger').all();
    assert.equal(f.setStatus('BUY', 'failed', 'test reversal', '').code, 409);
    assert.deepEqual(f.S('SELECT * FROM orders WHERE id=1').get(), before);
    assert.deepEqual(f.S('SELECT * FROM ledger').all(), ledger);
    assert.equal(f.balance(1), 8000000);
  } finally { f.sqlite.close(); }
});

test('valid buy reversal commits status and debit together', () => {
  const f = fixture(false);
  try {
    assert.equal(f.setStatus('BUY', 'failed', 'test reversal', '').order.status, 'failed');
    assert.equal(f.balance(1), 0);
    assert.equal(f.S("SELECT COUNT(*) AS n FROM ledger WHERE type='buy_reversal'").get().n, 1);
  } finally { f.sqlite.close(); }
});

test('broadcasted withdrawal remains locked against refund', () => {
  const f = fixture(true);
  try {
    const before = f.S('SELECT * FROM orders WHERE id=2').get();
    assert.equal(f.setStatus('WD', 'failed', 'test refund', '').code, 409);
    assert.deepEqual(f.S('SELECT * FROM orders WHERE id=2').get(), before);
    assert.equal(f.balance(1), 8000000);
  } finally { f.sqlite.close(); }
});
