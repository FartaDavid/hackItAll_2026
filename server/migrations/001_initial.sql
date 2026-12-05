CREATE TABLE users (
  id TEXT PRIMARY KEY,
  holder_sub TEXT NOT NULL UNIQUE,
  webauthn_user_handle BLOB NOT NULL UNIQUE CHECK(length(webauthn_user_handle) = 32),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL CHECK(counter BETWEEN 0 AND 4294967295),
  transports_json TEXT NOT NULL CHECK(json_valid(transports_json) AND json_type(transports_json) = 'array'),
  created_at INTEGER NOT NULL,
  UNIQUE(id, user_id)
) STRICT;

CREATE TABLE admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE CHECK(username = lower(username)),
  password_verifier TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'operator')),
  created_at INTEGER NOT NULL,
  disabled_at INTEGER CHECK(disabled_at >= created_at)
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  token_hash BLOB NOT NULL UNIQUE CHECK(length(token_hash) = 32),
  csrf_token BLOB NOT NULL CHECK(length(csrf_token) = 32),
  app TEXT NOT NULL CHECK(app IN ('authority', 'wallet', 'democracy')),
  user_id TEXT REFERENCES users(id),
  admin_id TEXT REFERENCES admins(id),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL CHECK(last_seen_at >= created_at),
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  revoked_at INTEGER CHECK(revoked_at >= created_at),
  CHECK((user_id IS NULL OR app = 'wallet') AND (admin_id IS NULL OR app <> 'wallet'))
) STRICT;
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_admin ON sessions(admin_id);

CREATE TABLE demo_participant_roster (
  id TEXT PRIMARY KEY,
  seat_code TEXT NOT NULL UNIQUE,
  display_label TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE enrollment_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  credential_id TEXT NOT NULL,
  token_hash BLOB NOT NULL UNIQUE CHECK(length(token_hash) = 32),
  status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  decided_at INTEGER CHECK(decided_at >= created_at),
  decided_by TEXT REFERENCES admins(id),
  decision_reason TEXT CHECK(decision_reason IN ('not_present', 'not_on_roster', 'other')),
  FOREIGN KEY(credential_id, user_id) REFERENCES webauthn_credentials(id, user_id),
  UNIQUE(id, user_id, credential_id),
  CHECK((status IN ('approved', 'rejected')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CHECK((decided_at IS NULL) = (decided_by IS NULL)),
  CHECK((status = 'rejected') = (decision_reason IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX one_pending_enrollment ON enrollment_requests(user_id) WHERE status = 'pending';
CREATE INDEX enrollments_status_expiry ON enrollment_requests(status, expires_at);
CREATE INDEX enrollments_user_created ON enrollment_requests(user_id, created_at);
CREATE INDEX enrollments_credential ON enrollment_requests(credential_id, user_id);
CREATE INDEX enrollments_decider ON enrollment_requests(decided_by);

CREATE TABLE human_passes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  credential_id TEXT NOT NULL UNIQUE REFERENCES webauthn_credentials(id),
  roster_id TEXT NOT NULL UNIQUE REFERENCES demo_participant_roster(id),
  enrollment_id TEXT NOT NULL UNIQUE,
  jwt TEXT NOT NULL,
  signing_kid TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > issued_at),
  revoked_at INTEGER CHECK(revoked_at >= issued_at),
  revoked_by TEXT REFERENCES admins(id),
  revocation_reason TEXT CHECK(revocation_reason IN ('enrollment_error', 'holder_request', 'demo_end')),
  FOREIGN KEY(enrollment_id, user_id, credential_id) REFERENCES enrollment_requests(id, user_id, credential_id),
  CHECK((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_by IS NULL) = (revocation_reason IS NULL))
) STRICT;
CREATE INDEX passes_expiry ON human_passes(revoked_at, expires_at);
CREATE INDEX passes_revoker ON human_passes(revoked_by);

CREATE TABLE demo_rounds (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  closed_at INTEGER CHECK(closed_at >= created_at),
  voter_key_check BLOB NOT NULL CHECK(length(voter_key_check) = 32)
) STRICT;
CREATE UNIQUE INDEX one_active_round ON demo_rounds((1)) WHERE closed_at IS NULL;

CREATE TABLE polls (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES demo_rounds(id),
  mode TEXT NOT NULL CHECK(mode IN ('unprotected', 'protected')),
  question TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(round_id, mode),
  UNIQUE(id, mode)
) STRICT;

CREATE TABLE poll_options (
  poll_id TEXT NOT NULL REFERENCES polls(id),
  id TEXT NOT NULL,
  option_key TEXT NOT NULL CHECK(option_key IN ('yes', 'no', 'abstain')),
  label TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 2),
  PRIMARY KEY(poll_id, id),
  UNIQUE(poll_id, option_key),
  UNIQUE(poll_id, position)
) STRICT;

CREATE TABLE verification_requests (
  id TEXT PRIMARY KEY,
  democracy_session_id TEXT NOT NULL REFERENCES sessions(id),
  poll_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  poll_mode TEXT NOT NULL CHECK(poll_mode = 'protected'),
  audience TEXT NOT NULL,
  callback_uri TEXT NOT NULL,
  state TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending', 'authorized', 'declined', 'accepted', 'rejected', 'expired')),
  terminal_code TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  resolved_at INTEGER CHECK(resolved_at >= created_at),
  FOREIGN KEY(poll_id, option_id) REFERENCES poll_options(poll_id, id),
  FOREIGN KEY(poll_id, poll_mode) REFERENCES polls(id, mode),
  CHECK((status = 'rejected') = (terminal_code IS NOT NULL)),
  CHECK((status IN ('declined', 'accepted', 'rejected', 'expired')) = (resolved_at IS NOT NULL))
) STRICT;
CREATE INDEX verification_status_expiry ON verification_requests(status, expires_at);
CREATE INDEX verification_session ON verification_requests(democracy_session_id);
CREATE INDEX verification_option ON verification_requests(poll_id, option_id);

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  purpose TEXT NOT NULL CHECK(purpose IN ('register', 'login', 'authorize')),
  challenge TEXT NOT NULL UNIQUE,
  registration_handle BLOB CHECK(length(registration_handle) = 32),
  request_id TEXT REFERENCES verification_requests(id),
  credential_id TEXT REFERENCES webauthn_credentials(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
  claimed_at INTEGER CHECK(claimed_at >= created_at),
  CHECK((purpose = 'register') = (registration_handle IS NOT NULL)),
  CHECK((purpose = 'authorize') = (request_id IS NOT NULL)),
  CHECK((request_id IS NULL) = (credential_id IS NULL))
) STRICT;
CREATE INDEX challenges_expiry ON webauthn_challenges(expires_at);
CREATE INDEX challenges_session ON webauthn_challenges(session_id);
CREATE INDEX challenges_request ON webauthn_challenges(request_id);
CREATE INDEX challenges_credential ON webauthn_challenges(credential_id);

CREATE TABLE authorization_codes (
  request_id TEXT PRIMARY KEY REFERENCES verification_requests(id),
  code_hash BLOB NOT NULL UNIQUE CHECK(length(code_hash) = 32),
  pass_id TEXT NOT NULL REFERENCES human_passes(id),
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at > issued_at),
  consumed_at INTEGER CHECK(consumed_at >= issued_at)
) STRICT;
CREATE INDEX codes_expiry ON authorization_codes(expires_at);
CREATE INDEX codes_pass ON authorization_codes(pass_id);

CREATE TABLE protected_votes (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  poll_mode TEXT NOT NULL CHECK(poll_mode = 'protected'),
  voter_key BLOB NOT NULL CHECK(length(voter_key) = 32),
  created_at INTEGER NOT NULL,
  FOREIGN KEY(poll_id, option_id) REFERENCES poll_options(poll_id, id),
  FOREIGN KEY(poll_id, poll_mode) REFERENCES polls(id, mode),
  UNIQUE(poll_id, voter_key)
) STRICT;
CREATE INDEX protected_votes_option ON protected_votes(poll_id, option_id);

CREATE TABLE attack_runs (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES demo_rounds(id),
  admin_id TEXT NOT NULL REFERENCES admins(id),
  scenario TEXT NOT NULL CHECK(scenario IN ('bulk_votes', 'credential_checks')),
  requested_count INTEGER CHECK(requested_count IN (100, 1000, 10000)),
  option_key TEXT CHECK(option_key IN ('yes', 'no', 'abstain')),
  status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'failed')),
  summary_json TEXT NOT NULL CHECK(json_valid(summary_json) AND json_type(summary_json) = 'object'),
  created_at INTEGER NOT NULL,
  started_at INTEGER CHECK(started_at >= created_at),
  finished_at INTEGER CHECK(finished_at >= coalesce(started_at, created_at)),
  duration_ms INTEGER CHECK(duration_ms >= 0),
  CHECK((scenario = 'bulk_votes') = (requested_count IS NOT NULL)),
  CHECK((requested_count IS NULL) = (option_key IS NULL))
) STRICT;
CREATE INDEX runs_round_created ON attack_runs(round_id, created_at);
CREATE INDEX runs_admin ON attack_runs(admin_id);
CREATE UNIQUE INDEX one_inflight_run ON attack_runs((1)) WHERE status IN ('queued', 'running');

CREATE TABLE unprotected_votes (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  poll_mode TEXT NOT NULL CHECK(poll_mode = 'unprotected'),
  source TEXT NOT NULL CHECK(source IN ('visitor', 'synthetic')),
  session_id TEXT REFERENCES sessions(id),
  submission_id TEXT NOT NULL,
  run_id TEXT REFERENCES attack_runs(id),
  created_at INTEGER NOT NULL,
  FOREIGN KEY(poll_id, option_id) REFERENCES poll_options(poll_id, id),
  FOREIGN KEY(poll_id, poll_mode) REFERENCES polls(id, mode),
  CHECK((source = 'visitor' AND session_id IS NOT NULL AND run_id IS NULL)
    OR (source = 'synthetic' AND session_id IS NULL AND run_id IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX unique_visitor_submission ON unprotected_votes(poll_id, session_id, submission_id) WHERE source = 'visitor';
CREATE UNIQUE INDEX unique_synthetic_submission ON unprotected_votes(run_id, submission_id) WHERE source = 'synthetic';
CREATE INDEX unprotected_votes_option ON unprotected_votes(poll_id, option_id);
CREATE INDEX unprotected_votes_session ON unprotected_votes(session_id);
CREATE INDEX unprotected_votes_run ON unprotected_votes(run_id);

CREATE TABLE vote_counters (
  poll_id TEXT NOT NULL REFERENCES polls(id),
  outcome TEXT NOT NULL,
  count INTEGER NOT NULL CHECK(count >= 0),
  PRIMARY KEY(poll_id, outcome)
) STRICT;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  actor_admin_id TEXT REFERENCES admins(id),
  event TEXT NOT NULL CHECK(event IN (
    'admin.login', 'admin.logout', 'enrollment.approved', 'enrollment.rejected',
    'enrollment.superseded', 'pass.revoked', 'simulation.started', 'demo.reset'
  )),
  target_kind TEXT NOT NULL,
  target_id TEXT,
  outcome TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX audit_created_id ON audit_events(created_at, id);
CREATE INDEX audit_actor ON audit_events(actor_admin_id);
