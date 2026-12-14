# Production recovery — signing compatibility

Scope: repair the production startup validation failure and rejected buy-reversal atomicity regression. This is not a complete security audit remediation or authorization to deploy.

## Configuration and rollout

- Keep the current APP_SECRET and every existing SEAL_SIGNATURES key unchanged. Verify that they are the original values used to sign historical rows; do not disclose them.
- For a short but existing legacy APP_SECRET, generate an independent 32-byte cryptographically random key privately (64 hex characters), for example with Node's crypto.randomBytes(32). Store it in Railway as APP_SECRET_V2, never in Git or support messages. The new code rejects missing legacy keys and malformed or identical v2 keys; normal production validation remains enabled.
- New HMACs and financial signatures use the new key when configured. Old financial signatures still verify via the original HMAC scheme. No existing rows are re-signed by the compatibility helper. The legacy verification path remains a residual trust dependency and cannot establish the integrity of previously unsigned or corrupted records.
- General HMAC rotation invalidates outstanding OTP codes and old admin gate cookies; users can request fresh codes and authenticate again. Session token hashing is unchanged.
- Keep trading and automated payouts disabled during recovery. Obtain a verified, consistent, restorable backup of the complete persistent SQLite volume (including WAL if present). Test a restore in an isolated environment with no live wallet, payment or Telegram credentials. Compare account balances, orders, ledger integrity and pending payout states before/after. Do not modify live data to make tests pass.
- Stage deployment and variable changes in coordination; do not enable ALLOW_INSECURE_DEV or ALLOW_CONSOLE_OTP to bypass failures. Keep DATA_DIR and existing volume mount unchanged.
- Verify startup, runtime logs, readiness and financial integrity before enabling any operation. Do not revert to pre-v2 code after new v2 signatures exist: old code cannot verify them. Preserve both keys and use a v2-compatible recovery revision. Plan a separately reviewed legacy-key retirement and independent checkpoint migration.

## Tests

With Node 22+:
```sh
node --check server.js
node --test security/signing.test.js security/status.test.js
```

The signing fixtures exercise old/new HMACs, mixed-generation ledger chains, invalid keys and tamper detection. Status fixtures run the extracted transaction body on in-memory SQLite with a transaction adapter; they are not full HTTP/server or better-sqlite3 integration tests. No production records or transactions are involved.

Outstanding: independent INR reconciliation, signing-service isolation, mandatory independent admin approval, independent ledger anchoring, full payout finality/recovery, mandatory metadata integrity, full session revocation and production integration testing. Do not mark the original audit fully remediated.
