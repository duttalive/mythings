# mythings

A free, open-source, local-first to-do app (Things 3–style). The hosted instance is **https://mythings.dynocoder.com**. SPEC.md is the full design; README.md covers setup.

## Architecture

- `src/`: Vite + React 19 PWA (TanStack Router, Tailwind v4, Radix popovers, dnd-kit). Font: Lexend, self-hosted via `@fontsource-variable/lexend` (works offline).
- `worker/`: Hono API on Cloudflare Workers. D1 holds users, sessions, emailed sign-in codes, connected Google accounts, push subscriptions and sealed encryption keys.
- One `UserStore` Durable Object per user (SQLite) holds that user's to-dos and is the source of truth; it streams changes over a hibernating WebSocket and runs alarms (repeats, reminders, Trash purge).
- Lists (2.2.0, SPEC §5.1): **Life Buckets** group **Areas** (ongoing to-dos, no deadline) and **Projects** (an outcome, optional deadline). Both buckets and areas are `area` rows told apart by `kind` ("bucket" | "area"); an area's `bucketId` names its bucket, and a project's `areaId` names its *bucket* (old field names kept so existing ids, sync and encrypted titles carry over). A to-do's `areaId` names an area. Every live area and project must be in a live bucket: `Applier.placeInBucket` (worker/apply.ts) enforces it. Client `ViewData` splits them into `areas` and `buckets` (`src/sync/hooks.ts`); `useListData()` has `areas` and `buckets` maps. Old data was converted once per account by `worker/life-buckets.ts` using `shared/structure.ts` (also used for version-1 export files).
- Task Notes (2.4.0, SPEC §10.10): a to-do's `notes` is edited with a TipTap editor in `src/notes/` (lazy-loaded via `src/notes/index.tsx`) and stored as Markdown; toggles and callouts are `:::toggle` / `:::callout` blocks. New block types need Markdown parse/render (see `tests/client/notes-markdown.test.ts`) so notes stay portable and encrypted as plain text. `/notes` lists and searches notes on the device.
- Clients keep a full copy in IndexedDB (Dexie) with an outbox, so every device works offline. Sync core: `src/sync/engine.ts` and `src/sync/outbox.ts` (the latter is DOM-free and shared with the service worker's Background Sync).
- `shared/`: schemas (zod), list views, dates, repeat rules: used by both sides.
- Theme colors are CSS variables in `src/styles.css` (light + dark, picked for 4.5:1 contrast); use `text-on-accent` on `bg-accent`.
- Sizes are in rem: the per-device Text size setting scales the root font size (`src/lib/textSize.ts`). Don't add `px` font sizes.
- Phones: use Tailwind's `pointer-coarse:` variant for finger-sized targets (rows ≥ 44px tall), keep fields ≥ 16px on touch (global rule in `styles.css`), and popovers turn into bottom sheets under 640px. The desktop sidebar width is per device (`SidebarResizer.tsx`).
- Auth (2.10.0/2.11.0, SPEC §8): no passwords at all (retired in 2.11.0; `password_hash` is `"!"` for everyone). `POST /api/auth/email/start` emails a link (`/email-sign-in?token=…`) and a 6-digit code (`worker/email-signin.ts`, D1 `email_challenges`, one per address, hashes only); `POST /api/auth/email/verify` takes `{token}` or `{challengeId, code}`, creates the account if new (`password_hash` = `NO_PASSWORD`, `"!"`) and signs in, replacing any current session. The link page (`EmailLinkPage`) only posts the token when its button is pressed, so scanners can't spend it. Both answer the same for any address; keep it that way. `users.name` is nullable; a new account without one gets the name step (`useFinishSignIn`). **Continue with Google** (2.11.0): server-side OpenID Connect with PKCE in `worker/oauth.ts` (provider config in `worker/google.ts`), D1 `identities` keyed by Google's `sub`; an existing account is linked by email only when Google is authoritative for the address (Gmail or `hd`), otherwise people sign in by email and connect Google in Settings (`src/auth/SignInMethods.tsx`). Tests and the local test servers use a stand-in Google (`worker/dev-oidc.ts`, `GOOGLE_CLIENT_ID=fake`, loopback only). Changing encryption keys or connecting Google needs a recent sign-in (`requireRecentSignIn`, `reauth_required`); the client confirms with an emailed code (`src/security/ConfirmByEmail.tsx`, `useRecentSignIn`). Sign-out always confirms (`SignOutButton`) and drops this browser's push subscription.
- End-to-end encryption (opt-in, 2.0.0; SPEC §8.5): text fields are AES-GCM "envelopes" (`e1:…`, `shared/crypto/`), encrypted in `SyncEngine.apply` before IndexedDB and decrypted in `src/sync/hooks.ts`. The data key is sealed under an **encryption passphrase** (separate from sign-in, `derivePassphraseKey`, version 2 keys with `user_keys.passphrase_salt`) and the recovery key; version 1 keys (pre-2.10.0) are sealed with the password's `encKey`, so that passphrase is the old password. Keys: `src/crypto/` (account flows, device key store shared with the service worker, in-memory session), UI in `src/security/` (unlock/lock screens, Settings → Security, passcode). Once `users.encrypted` is on, the Durable Object rejects plain text (`encryption_required`). Keys live in D1 `user_keys` (migration `0006`). Rules for new work:
  - A new field holding the user's words goes in `ENCRYPTED_FIELDS` (and `PLAIN_LIMITS` if it needs a length cap) in `shared/crypto/fields.ts`; its zod schema must accept an envelope too. Check plain-text limits on the device, before encrypting.
  - Read to-do text in the UI through `useViewData` / `useChecklist` (they decrypt); anything that reads Dexie directly gets envelopes and must use `decryptRows`. Write only through the engine (`useOps`), never straight to Dexie or the API.
  - The worker and Durable Object can't read titles or notes of encrypted accounts: search, sorting by text, matching tag names, export and import all run on the device. Server-side features (repeats, reminders, emails, push) may only use the readable metadata, and copy envelopes as-is.
  - The passphrase never leaves the device. Version 1 keys (encryption turned on before 2.10.0) are sealed with the old password's `encKey` (`deriveAccountKeys`); keep that derivation.
  - Text that can't be decrypted shows `UNREADABLE` (🔒); keep UI working with it. While locked, text writes throw `EncryptionLocked` and the outbox waits; don't treat that as a failed write.
  - Tests: `tests/shared/crypto.test.ts`, `tests/client/encryption.test.ts`, `tests/worker/encryption.test.ts`, `e2e/encryption.spec.ts`. Flows that touch text, sync or auth should be checked with encryption both on and off.
- Auth limits beyond the per-minute bindings (email cooldown and daily cap, failed-login lock, 180-day session maximum) live in `worker/limits.ts` and `worker/session.ts`; SPEC §8 lists the numbers.
- Production sign-ups are open (`SIGNUPS_OPEN: "true"`, since 1.3.0); `.dev.vars` sets it `true` for dev and e2e too.
- Signed-out visitors at `/` see the public home page (`src/home/HomePage.tsx`); `/login` and `/signup` show the auth forms, and any other path shows sign-in. `/changelog`, `/privacy` and `/terms` (`src/routes/legal.tsx`; update `LEGAL_UPDATED` when their text changes) are public too.
- Security headers: pages and files get them from `public/_headers` (CSP with a hash of the inline script in `index.html`; `tests/client/headers.test.ts` catches drift, so update the hash when that script changes), the API from `securityHeaders` in `worker/index.ts`. `/api/dev/mail` only answers loopback requests.

## Commands (run pnpm via corepack)

- `corepack pnpm dev`: http://localhost:5173 (needs `.dev.vars`, see `.dev.vars.example`; `pnpm db:migrate:local` after new migrations). With `DEV_MAILBOX=true`, emails aren't sent; read sign-in codes and links at http://localhost:5173/api/dev/mail (404 in production, where it's "false").
- `corepack pnpm test`: unit + worker tests. `corepack pnpm e2e`: Playwright in installed Chrome against a production build with throwaway state (`scripts/e2e-server.sh`).
- `corepack pnpm lint` / `format` / `typecheck`. Run all of these plus e2e before shipping.

## Versions and releases (maintainer; always follow)

- Versions are `MAJOR.MINOR.PATCH`, tagged `vX.Y.Z`:
  - **major** (v1 → v2): big upgrades;
  - **minor** (1.0.x → 1.1.0): new features and bug fixes;
  - **patch** (1.0.0 → 1.0.1): small changes and tweaks.
- `CHANGELOG.md` is the single source of truth. Its newest `## Version X.Y.Z — YYYY-MM-DD` entry is the app version (`APP_VERSION` in `src/changelog.ts`), shown in Settings → About and on the public `/changelog` page.
- Ship every production change as a release: `corepack pnpm ship` = `pnpm release` (defaults to patch) → `pnpm run deploy` (build, remote D1 migrations, `wrangler deploy`) → `git push --follow-tags`.
- For a minor or major release, run the steps separately: `pnpm release minor` (or `major`), then `pnpm run deploy`, then `git push --follow-tags`.
- **With every update or feature you ship, handle the user-facing docs too, without being asked:**
  - Changelog: describe only what people can see and do (features, fixes, wording like "you'll be asked to sign in again after a long time"). Never publish security details or internals, even though the code is open source: no rate limits, cooldowns, lockout thresholds, link expiry times, session lifetimes, table or route names, or how a fix works. Keep commit subjects (which seed the entry) to the same rule, and edit the entry before deploying.
  - Legal pages (`src/routes/legal.tsx`): check whether the change affects what's stored, who processes it, emails, cookies or device storage, notifications, or what users agree to. If so, update the Privacy Policy / Terms in plain terms (no security internals there either) and bump `LEGAL_UPDATED`; significant changes get a line in the changelog.
  - User guide (`Core_User_Guide.md`): the end-to-end guide to every feature and flow. Update the sections a change touches (new features get their own section or subsection, plus the contents, shortcuts table, Settings or FAQ entries they affect), describing what users see and do, in the same voice as the changelog and with the same no-security-details rule. Commit it with the change, before releasing.
  - Guide screenshots live in `docs/guide/` and come from `corepack pnpm guide:screenshots` (`scripts/guide-screenshots/`: a made-up account seeded from `seed.ts` on a throwaway local build, port 4175). When a change alters a screen the guide shows, add or update its step there, rerun it, check the images and commit them with the guide.
- `pnpm release` writes the entry from commit subjects since the last tag, so write subjects as user-facing changes. `--notes "…"` adds a summary line, and `--dry-run` previews. Polish the entry by amending the release commit and re-tagging, before deploying.
- `pnpm release` also stamps the new version at the top of `Core_User_Guide.md` (`tests/client/guide.test.ts` checks it matches the app version), and refuses to release if `src/`, `shared/`, `worker/`, `public/` or `index.html` changed since the last tag but the guide didn't. `--dry-run` only warns. Pass `--guide-unchanged` only when users won't notice anything (an internal refactor, a test-only fix).
- Installed PWAs update themselves: `src/pwa/register.ts` applies a new service worker as soon as it's downloaded (deferred only while typing) and shows "Updated to version X". `public/_headers` keeps `/`, `index.html`, `sw.js` and the manifest `no-cache`. Never switch back to a prompt-to-update flow.

## Deployment config

- Deploy settings live in `wrangler.jsonc` (domain, D1 `database_id`, `APP_ORIGIN`, `MAIL_FROM`, `VAPID_SUBJECT`); they're the hosted instance's, and forks change them (README → "Deploy your own"). The CSP's `connect-src` in `public/_headers` names the same domain.
- Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (only in Cloudflare; `pnpm vapid` makes a new pair), `GOOGLE_CLIENT_SECRET` (the OAuth web client's; `GOOGLE_CLIENT_ID` is a var in `wrangler.jsonc`). `.dev.vars` overrides vars locally (`APP_ORIGIN=http://localhost:5173`) and is never committed.
- Email: Cloudflare Email Sending via the `EMAIL` binding, from `MAIL_FROM` (sign-in codes and links; `worker/mail.ts`).
- Rate limits (`wrangler.jsonc`): sign-in emails 5/min per IP and per address (`SIGNUP_LIMITER`); code and link checks 5/min per IP (`LOGIN_LIMITER`). Keyed on `cf-connecting-ip`; local requests (none or loopback) aren't limited.
- D1 schema changes: a new numbered file in `worker/db/migrations/` (applied by `pnpm run deploy`). Durable Object schema changes: `worker/do-migrations.ts`.

## Open source

- Licensed AGPL-3.0-only (`LICENSE`). Contributions follow `CONTRIBUTING.md` (bug fixes directly, features after an agreed issue); security reports go through GitHub private vulnerability reporting (`SECURITY.md`).
- Never commit secrets, real user data, or the maintainer's private notes: those live in the git-ignored `CLAUDE.local.md`.
