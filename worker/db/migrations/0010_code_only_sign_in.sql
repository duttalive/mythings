-- Sign-in emails carry only a 6-digit code now: no sign-in link (SPEC §8).
-- The table only holds codes waiting to be used, a few minutes at most, so
-- it's rebuilt without the link column; anyone mid-sign-in asks for a new code.
DROP TABLE email_challenges;
CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  -- From an older sign-up form, for a new account; NULL when signing in.
  name TEXT,
  tz TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
