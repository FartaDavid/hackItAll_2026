-- Show the devices a wallet is used on, not only its passkeys. Apple Passwords and Google Password Manager sync one
-- passkey to all of a person's devices, so a Mac and an iPhone can share a single passkey and still be two devices.

-- The passkey provider the authenticator reported at creation (an AAGUID). Null for passkeys that predate it.
ALTER TABLE webauthn_credentials ADD COLUMN aaguid TEXT CHECK(aaguid IS NULL OR length(aaguid) = 36);

-- Each device a passkey was used on, named from its browser ("iPhone · Safari"). A row is written when the passkey
-- proves itself on that device: wallet creation, sign-in, joining, adding a device, or confirming a vote.
CREATE TABLE credential_devices (
  credential_id TEXT NOT NULL REFERENCES webauthn_credentials(id),
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 64),
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL CHECK(last_seen_at >= first_seen_at),
  PRIMARY KEY(credential_id, label)
) STRICT;

-- A link remembers which session made it, so signing out there closes it, and which device used it.
ALTER TABLE device_links ADD COLUMN created_session_id TEXT;
ALTER TABLE device_links ADD COLUMN joined_label TEXT CHECK(joined_label IS NULL OR length(joined_label) BETWEEN 1 AND 64);
CREATE INDEX device_links_session ON device_links(created_session_id);

-- Before the Authority was removed, a vote could be rejected for a revoked, expired or invalid Human Pass. Those
-- codes no longer exist, and a receipt that still named one could not be read. Report them as a missing authorization.
UPDATE verification_requests SET terminal_code = 'AUTHORIZATION_REQUIRED' WHERE terminal_code LIKE 'PASS\_%' ESCAPE '\';
INSERT INTO vote_counters (poll_id, outcome, count)
SELECT poll_id, 'AUTHORIZATION_REQUIRED', SUM(count) FROM vote_counters WHERE outcome LIKE 'PASS\_%' ESCAPE '\' GROUP BY poll_id
ON CONFLICT(poll_id, outcome) DO UPDATE SET count = count + excluded.count;
DELETE FROM vote_counters WHERE outcome LIKE 'PASS\_%' ESCAPE '\';
