-- foreign-keys: off
-- A wallet can hold a passkey on each of the person's devices. Every device keeps its own key, because a passkey
-- cannot be copied out of an authenticator, and they all belong to one wallet, so there is still one vote.
-- Wallets and passkeys that exist keep working unchanged.

-- A wallet used to be limited to one passkey (UNIQUE on user_id). Rebuild the table without that limit.
CREATE TABLE webauthn_credentials_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL CHECK(counter BETWEEN 0 AND 4294967295),
  transports_json TEXT NOT NULL CHECK(json_valid(transports_json) AND json_type(transports_json) = 'array'),
  created_at INTEGER NOT NULL,
  device_type TEXT CHECK(device_type IN ('singleDevice', 'multiDevice')),
  backed_up INTEGER CHECK(backed_up IN (0, 1)),
  UNIQUE(id, user_id)
) STRICT;
INSERT INTO webauthn_credentials_new (id, user_id, public_key, counter, transports_json, created_at, device_type, backed_up)
SELECT id, user_id, public_key, counter, transports_json, created_at, device_type, backed_up FROM webauthn_credentials;
DROP TABLE webauthn_credentials;
ALTER TABLE webauthn_credentials_new RENAME TO webauthn_credentials;
CREATE INDEX credentials_user ON webauthn_credentials(user_id, created_at);
CREATE INDEX credentials_created ON webauthn_credentials(created_at DESC);

-- One-time codes that let a new device join a wallet. The code is stored as a digest and lives for minutes.
CREATE TABLE device_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  code_hash BLOB NOT NULL UNIQUE CHECK(length(code_hash) = 32),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  consumed_at INTEGER CHECK(consumed_at >= created_at)
) STRICT;
CREATE INDEX device_links_user ON device_links(user_id);
CREATE INDEX device_links_expiry ON device_links(expires_at);

-- Challenges gain two purposes: `confirm` (a fresh fingerprint check before a link is made) and `link` (creating the
-- passkey on the new device). A consent challenge no longer names one passkey, because a wallet may have several.
CREATE TABLE webauthn_challenges_new (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  purpose TEXT NOT NULL CHECK(purpose IN ('register', 'login', 'authorize', 'confirm', 'link')),
  challenge TEXT NOT NULL UNIQUE,
  registration_handle BLOB CHECK(length(registration_handle) = 32),
  request_id TEXT REFERENCES verification_requests(id),
  credential_id TEXT REFERENCES webauthn_credentials(id),
  link_id TEXT REFERENCES device_links(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  claimed_at INTEGER CHECK(claimed_at >= created_at),
  CHECK((purpose = 'register') = (registration_handle IS NOT NULL)),
  CHECK((purpose = 'authorize') = (request_id IS NOT NULL)),
  CHECK((purpose = 'link') = (link_id IS NOT NULL))
) STRICT;
INSERT INTO webauthn_challenges_new (id, session_id, purpose, challenge, registration_handle, request_id, credential_id, created_at, expires_at, claimed_at)
SELECT id, session_id, purpose, challenge, registration_handle, request_id, credential_id, created_at, expires_at, claimed_at FROM webauthn_challenges;
DROP TABLE webauthn_challenges;
ALTER TABLE webauthn_challenges_new RENAME TO webauthn_challenges;
CREATE INDEX challenges_expiry ON webauthn_challenges(expires_at);
CREATE INDEX challenges_session ON webauthn_challenges(session_id);
CREATE INDEX challenges_request ON webauthn_challenges(request_id);
CREATE INDEX challenges_credential ON webauthn_challenges(credential_id);
CREATE INDEX challenges_link ON webauthn_challenges(link_id);
