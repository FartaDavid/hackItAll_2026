-- ORIGIN no longer has an Authority. A wallet is a device-bound passkey that the authenticator
-- unlocks with a fingerprint, face, or screen lock, so there are no enrollments, Human Passes or roster seats.
-- Wallet accounts, passkeys, sessions, polls and votes are kept.

-- A request that was already authorized holds a code tied to a Human Pass. Authorization is now per
-- wallet, and an in-flight code could outlive the change, so close those requests.
UPDATE verification_requests
SET status = 'expired', resolved_at = CAST(strftime('%s', 'now') AS INTEGER)
WHERE status = 'authorized';

-- Authorization codes point at the wallet that authorized the vote instead of a pass.
-- Existing rows are carried over so that a replayed code is still recognized as used.
CREATE TABLE authorization_codes_new (
  request_id TEXT PRIMARY KEY REFERENCES verification_requests(id),
  code_hash BLOB NOT NULL UNIQUE CHECK(length(code_hash) = 32),
  user_id TEXT NOT NULL REFERENCES users(id),
  credential_id TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > issued_at),
  consumed_at INTEGER CHECK(consumed_at >= issued_at),
  FOREIGN KEY(credential_id, user_id) REFERENCES webauthn_credentials(id, user_id)
) STRICT;
INSERT INTO authorization_codes_new (request_id, code_hash, user_id, credential_id, issued_at, expires_at, consumed_at)
SELECT c.request_id, c.code_hash, p.user_id, p.credential_id, c.issued_at, c.expires_at, c.consumed_at
FROM authorization_codes c JOIN human_passes p ON p.id = c.pass_id;
DROP TABLE authorization_codes;
ALTER TABLE authorization_codes_new RENAME TO authorization_codes;
CREATE INDEX codes_expiry ON authorization_codes(expires_at);
CREATE INDEX codes_wallet ON authorization_codes(credential_id, user_id);

DROP TABLE human_passes;
DROP TABLE enrollment_requests;
DROP TABLE demo_participant_roster;

-- What the authenticator reported when the passkey was created. Null for passkeys that predate this record.
-- `multiDevice` means the platform syncs the passkey (iCloud Keychain, Google Password Manager).
ALTER TABLE webauthn_credentials ADD COLUMN device_type TEXT CHECK(device_type IN ('singleDevice', 'multiDevice'));
ALTER TABLE webauthn_credentials ADD COLUMN backed_up INTEGER CHECK(backed_up IN (0, 1));

-- Only operator events remain in the audit log.
CREATE TABLE audit_events_new (
  id TEXT PRIMARY KEY,
  actor_admin_id TEXT REFERENCES admins(id),
  event TEXT NOT NULL CHECK(event IN ('admin.login', 'admin.logout', 'simulation.started', 'demo.reset')),
  target_kind TEXT NOT NULL,
  target_id TEXT,
  outcome TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
INSERT INTO audit_events_new
SELECT id, actor_admin_id, event, target_kind, target_id, outcome, created_at FROM audit_events
WHERE event IN ('admin.login', 'admin.logout', 'simulation.started', 'demo.reset');
DROP TABLE audit_events;
ALTER TABLE audit_events_new RENAME TO audit_events;
CREATE INDEX audit_created_id ON audit_events(created_at, id);
CREATE INDEX audit_actor ON audit_events(actor_admin_id);

-- The Authority site had its own sessions. Nothing else references them.
DELETE FROM sessions WHERE app = 'authority';
