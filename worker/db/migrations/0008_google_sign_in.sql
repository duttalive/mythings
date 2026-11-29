-- "Continue with Google" (SPEC §8), and the end of passwords.
--
-- A Google account is tied to a mythings account by Google's stable account
-- id (`sub`), never by email alone. `email` is what Google last said, shown
-- in Settings. One Google account belongs to at most one mythings account.
CREATE TABLE identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX idx_identities_user ON identities(user_id);

-- Passwords are gone: everyone signs in by email or with Google. No password
-- matches '!'. Encryption keys sealed with an old password (version 1) don't
-- depend on this column and keep working.
UPDATE users SET password_hash = '!' WHERE password_hash != '!';
DROP TABLE login_failures;
