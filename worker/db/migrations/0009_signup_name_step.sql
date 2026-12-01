-- One sign-in screen for everyone (SPEC §8). Someone new who has proved
-- their email (with the emailed code or link) or their Google account isn't
-- given an account until they say what to call them: until then, this row
-- holds the sign-up, found through a short-lived cookie. Only a hash of the
-- cookie's token is kept.
CREATE TABLE signup_tickets (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  -- A name to suggest (Google's), or NULL.
  name_hint TEXT,
  tz TEXT NOT NULL,
  -- Set when the sign-up came through Google: the account to connect.
  google_sub TEXT,
  google_email TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
