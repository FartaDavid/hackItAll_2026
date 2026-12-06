-- Keep the cost of every request independent of how many wallets and votes exist.

-- "Is this person already a wallet?" lists the newest wallets. Without an index that sorts the whole table.
CREATE INDEX credentials_created ON webauthn_credentials(created_at DESC);

-- Cleanup finds finished requests by their expiry.
CREATE INDEX verification_expiry ON verification_requests(expires_at);

-- Votes per option, kept in step with the vote rows inside the same transaction. The dashboard polls every two
-- seconds for every visitor, and counting a million vote rows each time does not scale.
CREATE TABLE option_tallies (
  poll_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  votes INTEGER NOT NULL CHECK(votes >= 0),
  PRIMARY KEY(poll_id, option_id),
  FOREIGN KEY(poll_id, option_id) REFERENCES poll_options(poll_id, id)
) STRICT;
INSERT INTO option_tallies (poll_id, option_id, votes)
SELECT poll_id, option_id, COUNT(*) FROM protected_votes GROUP BY poll_id, option_id;
INSERT INTO option_tallies (poll_id, option_id, votes)
SELECT poll_id, option_id, COUNT(*) FROM unprotected_votes GROUP BY poll_id, option_id;
