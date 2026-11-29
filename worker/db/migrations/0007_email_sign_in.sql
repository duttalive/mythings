-- Sign-in and sign-up by email (SPEC §8): one email carries a link and a
-- six-digit code, and either one signs in (creating the account the first
-- time). New accounts have no password; their password_hash is '!', which
-- no password matches.
--
-- One challenge per address; asking again replaces it. Only hashes of the
-- link token and the code are kept.
CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  -- From the sign-up form, for a new account; NULL when signing in.
  name TEXT,
  tz TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  link_hash TEXT UNIQUE NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Replaced by email_challenges.
DROP TABLE signup_links;
DROP TABLE pending_signups;

-- The encryption passphrase (SPEC §8.5) replaces the password as what seals
-- the data key. Version 2 keys derive the passphrase's key with this random
-- salt; version 1 keys (NULL here) keep deriving it from the email, and their
-- passphrase is the account's old password. wrapped_by_password now holds
-- the key sealed under the passphrase.
ALTER TABLE user_keys ADD COLUMN passphrase_salt TEXT;
