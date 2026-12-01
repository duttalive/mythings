// The last step of signing up (SPEC §8). Signing in with the emailed code or
// link, or with Google, proves who someone is; if they're new, no account is
// made until they tell us what to call them. Until then the sign-up waits in
// D1 `signup_tickets`, tied to this browser by a short-lived cookie.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { nameSchema } from "../shared/schema";
import { findOrCreateUser } from "./accounts";
import { randomToken, sha256Hex } from "./crypto";
import { ApiError, readJson } from "./http";
import { createSession, endThisSession } from "./session";
import { type AppEnv, toMe } from "./types";

// __Host-: only this exact host can set it, so a sibling subdomain can't plant one.
const SIGNUP_COOKIE = "__Host-mt_signup";
/** How long someone has to choose a name before starting again. */
export const SIGNUP_TTL_MS = 30 * 60 * 1000;

type Ticket = {
	token_hash: string;
	email: string;
	name_hint: string | null;
	tz: string;
	google_sub: string | null;
	google_email: string | null;
};

/**
 * Holds a sign-up for someone who has proved `email` (and, through Google,
 * `google`) but has no account yet, and sets the cookie that finds it.
 */
export async function holdSignup(
	c: Context<AppEnv>,
	details: {
		email: string;
		nameHint: string | null;
		tz: string;
		google?: { sub: string; email: string };
	},
): Promise<void> {
	const token = randomToken();
	const now = Date.now();
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM signup_tickets WHERE expires_at <= ?").bind(
			now,
		),
		c.env.DB.prepare(
			`INSERT INTO signup_tickets (token_hash, email, name_hint, tz, google_sub, google_email, expires_at, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		).bind(
			await sha256Hex(token),
			details.email,
			details.nameHint,
			details.tz,
			details.google?.sub ?? null,
			details.google?.email ?? null,
			now + SIGNUP_TTL_MS,
			now,
		),
	]);
	setCookie(c, SIGNUP_COOKIE, token, {
		path: "/",
		httpOnly: true,
		secure: true,
		sameSite: "Lax",
		maxAge: SIGNUP_TTL_MS / 1000,
	});
}

async function findTicket(c: Context<AppEnv>): Promise<Ticket | null> {
	const token = getCookie(c, SIGNUP_COOKIE);
	if (!token) return null;
	return c.env.DB.prepare(
		"SELECT * FROM signup_tickets WHERE token_hash = ? AND expires_at > ?",
	)
		.bind(await sha256Hex(token), Date.now())
		.first<Ticket>();
}

const clearCookie = (c: Context<AppEnv>) =>
	deleteCookie(c, SIGNUP_COOKIE, { path: "/", secure: true });

const finishSchema = z.object({
	name: nameSchema.pipe(z.string().min(1, "Enter your name")),
});

export const signup = new Hono<AppEnv>();

signup.use(async (c, next) => {
	if (c.env.AUTH_MODE === "access") throw new ApiError(400, "auth_mode_access");
	await next();
});

/** The sign-up waiting in this browser: the email, and a name to suggest. */
signup.get("/", async (c) => {
	const ticket = await findTicket(c);
	if (!ticket) throw new ApiError(404, "signup_expired");
	return c.json({
		email: ticket.email,
		nameHint: ticket.name_hint,
		google: ticket.google_sub !== null,
	});
});

/** The name: creates the account (connecting Google, if that's how they came) and signs in. */
signup.post("/", async (c) => {
	const { name } = await readJson(c, finishSchema);
	const ticket = await findTicket(c);
	if (!ticket) throw new ApiError(404, "signup_expired");
	// Used up first, so the same sign-up can't be finished twice at once.
	const claimed = await c.env.DB.prepare(
		"DELETE FROM signup_tickets WHERE token_hash = ?",
	)
		.bind(ticket.token_hash)
		.run();
	if (claimed.meta.changes !== 1) throw new ApiError(404, "signup_expired");
	clearCookie(c);

	const { user, created } = await findOrCreateUser(c.env, {
		email: ticket.email,
		name,
		tz: ticket.tz,
	});
	if (ticket.google_sub && ticket.google_email) {
		const now = Date.now();
		await c.env.DB.prepare(
			`INSERT INTO identities (provider, subject, user_id, email, created_at, last_used_at)
			 VALUES ('google', ?, ?, ?, ?, ?) ON CONFLICT(provider, subject) DO NOTHING`,
		)
			.bind(ticket.google_sub, user.id, ticket.google_email, now, now)
			.run();
	}
	await endThisSession(c);
	await createSession(c, user.id);
	return c.json({ user: toMe(user), created }, created ? 201 : 200);
});

/** "Use a different account": forgets the waiting sign-up. */
signup.delete("/", async (c) => {
	const token = getCookie(c, SIGNUP_COOKIE);
	if (token)
		await c.env.DB.prepare("DELETE FROM signup_tickets WHERE token_hash = ?")
			.bind(await sha256Hex(token))
			.run();
	clearCookie(c);
	return c.json({ ok: true });
});
