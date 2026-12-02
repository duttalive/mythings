// Signing in, and signing up, by email (SPEC §8): we email a 6-digit code,
// and typing it in signs in (or, for someone new, leads to the name step).
// Nothing here reveals whether an address has an account.

import { Hono } from "hono";
import { ulid } from "ulid";
import { emailStartSchema, emailVerifySchema } from "../shared/schema";
import { findUserByEmail } from "./accounts";
import { clientIp, limit, limitAddress } from "./auth";
import { sha256Hex } from "./crypto";
import { ApiError, readJson } from "./http";
import { countEmail } from "./limits";
import {
	finishSignupMail,
	type Mail,
	noAccountMail,
	sendMail,
	signInMail,
} from "./mail";
import { createSession, endThisSession } from "./session";
import { holdSignup } from "./signup";
import { type AppEnv, toMe } from "./types";

type Env = AppEnv["Bindings"];

/** How long an emailed code works. */
export const EMAIL_CHALLENGE_TTL_MS = 15 * 60 * 1000;
/** Wrong codes before the challenge is used up (a new email is needed). */
export const MAX_CODE_ATTEMPTS = 5;

export const emailSignIn = new Hono<AppEnv>();

emailSignIn.use(async (c, next) => {
	if (c.env.AUTH_MODE === "access") throw new ApiError(400, "auth_mode_access");
	await next();
});

/** Six random digits, every value equally likely. */
export function newCode(): string {
	const limit = 4_294_000_000; // a multiple of 1,000,000 below 2^32
	const buf = new Uint32Array(1);
	do crypto.getRandomValues(buf);
	while ((buf[0] as number) >= limit);
	return String((buf[0] as number) % 1_000_000).padStart(6, "0");
}

/** The code is hashed with its challenge, so equal codes hash differently. */
const codeHash = (challengeId: string, code: string) =>
	sha256Hex(`${challengeId}:${code}`);

/**
 * Emails a 6-digit code. Answers 202 with the challenge's id (which the
 * code is checked against) whether or not the address has an account, and
 * does the same work either way. Asking again replaces the challenge.
 */
emailSignIn.post("/start", async (c) => {
	const { email, name, tz } = await readJson(c, emailStartSchema);
	const ip = clientIp(c);
	await limit(c.env.SIGNUP_LIMITER, ip);
	await limitAddress(c.env.SIGNUP_LIMITER, ip, email);
	if (ip !== null) await countEmail(c.env, "signin", email);

	const existing = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?")
		.bind(email)
		.first();
	const signupsOpen = c.env.SIGNUPS_OPEN === "true";

	const id = ulid();
	const code = newCode();
	const now = Date.now();
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM email_challenges WHERE expires_at <= ?").bind(
			now,
		),
		c.env.DB.prepare(
			`INSERT INTO email_challenges (id, email, name, tz, code_hash, attempts, expires_at, created_at)
			 VALUES (?, ?, ?, ?, ?, 0, ?, ?)
			 ON CONFLICT(email) DO UPDATE SET id = excluded.id, name = excluded.name,
			   tz = excluded.tz, code_hash = excluded.code_hash,
			   attempts = 0, expires_at = excluded.expires_at, created_at = excluded.created_at`,
		).bind(
			id,
			email,
			name || null,
			tz ?? "UTC",
			await codeHash(id, code),
			now + EMAIL_CHALLENGE_TTL_MS,
			now,
		),
	]);

	const mail: Mail = existing
		? signInMail(email, code)
		: signupsOpen
			? finishSignupMail(email, code)
			: noAccountMail(email);
	try {
		await sendMail(c.env, mail);
	} catch (err) {
		console.error("Sign-in email failed", err);
		throw new ApiError(502, "email_failed");
	}
	return c.json({ challengeId: id }, 202);
});

type Challenge = {
	id: string;
	email: string;
	name: string | null;
	tz: string;
	code_hash: string;
	attempts: number;
};

/**
 * Checks a typed code. Each try counts, before the comparison, so parallel
 * guesses can't get past the limit; the last wrong one deletes the challenge.
 */
async function checkCode(
	env: Env,
	challengeId: string,
	code: string,
): Promise<Challenge> {
	const row = await env.DB.prepare(
		`UPDATE email_challenges SET attempts = attempts + 1
		 WHERE id = ? AND expires_at > ? AND attempts < ?
		 RETURNING *`,
	)
		.bind(challengeId, Date.now(), MAX_CODE_ATTEMPTS)
		.first<Challenge>();
	if (!row) throw new ApiError(400, "code_expired");
	const expected = new TextEncoder().encode(row.code_hash);
	const actual = new TextEncoder().encode(await codeHash(row.id, code));
	if (
		actual.byteLength === expected.byteLength &&
		crypto.subtle.timingSafeEqual(actual, expected)
	)
		return row;
	if (row.attempts >= MAX_CODE_ATTEMPTS) {
		await env.DB.prepare("DELETE FROM email_challenges WHERE id = ?")
			.bind(row.id)
			.run();
		throw new ApiError(400, "code_expired");
	}
	throw new ApiError(400, "wrong_code");
}

/**
 * Signs in with the typed code. For an address with no
 * account (while sign-ups are open), answers `needsName` and holds the
 * sign-up until a name is given (worker/signup.ts). Signed in already, this
 * replaces that session with a new one, which counts as signing in again
 * for changes that need a recent sign-in.
 */
emailSignIn.post("/verify", async (c) => {
	const body = await readJson(c, emailVerifySchema);
	const ip = clientIp(c);
	await limit(c.env.LOGIN_LIMITER, ip, "email-verify");

	const challenge = await checkCode(c.env, body.challengeId, body.code);
	// Used up before signing in, so it can't be used twice at once.
	const claimed = await c.env.DB.prepare(
		"DELETE FROM email_challenges WHERE id = ?",
	)
		.bind(challenge.id)
		.run();
	if (claimed.meta.changes !== 1) throw new ApiError(400, "code_expired");

	const user = await findUserByEmail(c.env, challenge.email);
	if (!user) {
		// Someone new: their account is made once they give a name (worker/signup.ts).
		if (c.env.SIGNUPS_OPEN !== "true")
			throw new ApiError(403, "signups_closed");
		await holdSignup(c, {
			email: challenge.email,
			nameHint: challenge.name,
			tz: challenge.tz,
		});
		return c.json({ needsName: true, email: challenge.email });
	}

	await endThisSession(c);
	await createSession(c, user.id);
	return c.json({ user: toMe(user) });
});
