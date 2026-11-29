import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { credentialsSchema } from "../shared/schema";
import { getAccessUser } from "./access";
import { getDummyHash, hashPassword, verifyPassword } from "./crypto";
import { ApiError, readJson } from "./http";
import {
	checkLoginLock,
	clearLoginFailures,
	recordLoginFailure,
} from "./limits";
import {
	createSession,
	destroySession,
	destroyUserSessions,
	getSessionUser,
} from "./session";
import { type AppEnv, NO_PASSWORD, toMe, type UserRow } from "./types";

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
	const row =
		c.env.AUTH_MODE === "access"
			? await getAccessUser(c)
			: await getSessionUser(c);
	if (!row) throw new ApiError(401, "unauthorized");
	c.set("user", toMe(row));
	await next();
});

/** Rejects password-auth routes when the app runs behind Cloudflare Access. */
const passwordModeOnly = createMiddleware<AppEnv>(async (c, next) => {
	if (c.env.AUTH_MODE === "access") throw new ApiError(400, "auth_mode_access");
	await next();
});

export const auth = new Hono<AppEnv>();

/** The caller's IP, or null for local development (no header, or loopback), which isn't rate limited. */
export const clientIp = (c: {
	req: { header: (name: string) => string | undefined };
}) => {
	const ip = c.req.header("cf-connecting-ip");
	return !ip || ip === "127.0.0.1" || ip === "::1" ? null : ip;
};

/** Rejects with 429 once a key is over its limit. Local development (no client IP) isn't limited. */
export async function limit(
	limiter: RateLimit,
	ip: string | null,
	scope = "",
): Promise<void> {
	if (ip === null) return;
	const { success } = await limiter.limit({
		key: scope ? `${ip}:${scope}` : ip,
	});
	if (!success) throw new ApiError(429, "too_many_attempts");
}

/** Limits by email address alone, whichever IPs the requests come from (so one inbox can't be flooded). */
export function limitAddress(
	limiter: RateLimit,
	ip: string | null,
	email: string,
): Promise<void> {
	return ip === null ? Promise.resolve() : limit(limiter, "mail", email);
}

auth.get("/config", (c) =>
	c.json({ mode: c.env.AUTH_MODE, signupsOpen: c.env.SIGNUPS_OPEN === "true" }),
);

/**
 * Password sign-in, for accounts made before email sign-in (2.10.0). New
 * accounts have no password.
 *
 * Checks a password key (and, for an account not yet upgraded, the legacy
 * password) against a stored hash. On a legacy match the caller stores the
 * hash of the key instead (`upgrade`).
 */
export async function checkPassword(
	hash: string | undefined,
	password: string,
	legacyPassword: string | undefined,
): Promise<{ ok: boolean; upgrade: boolean }> {
	// No account, or one without a password: spend the same time as on a
	// wrong password, so the answer doesn't reveal which it is.
	const stored = hash && hash !== NO_PASSWORD ? hash : await getDummyHash();
	const { ok, needsRehash } = await verifyPassword(password, stored);
	if (ok) return { ok: true, upgrade: needsRehash };
	if (legacyPassword === undefined) return { ok: false, upgrade: false };
	const legacy = await verifyPassword(legacyPassword, stored);
	return { ok: legacy.ok, upgrade: legacy.ok };
}

auth.post("/login", passwordModeOnly, async (c) => {
	const { email, password, legacyPassword } = await readJson(
		c,
		credentialsSchema,
	);

	const ip = clientIp(c);
	// Per IP across all emails (so one IP can't try a password on many
	// accounts), per IP + email, and per email from any IP (so many IPs can't
	// share the guessing on one account).
	await limit(c.env.LOGIN_LIMITER, ip);
	await limit(c.env.LOGIN_LIMITER, ip, email);
	await limitAddress(c.env.LOGIN_LIMITER, ip, email);
	await checkLoginLock(c.env, email);

	const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?")
		.bind(email)
		.first<UserRow>();
	const { ok, upgrade } = await checkPassword(
		user?.password_hash,
		password,
		legacyPassword,
	);
	if (!user || !ok) {
		await recordLoginFailure(c.env, email);
		throw new ApiError(401, "invalid_credentials");
	}
	await clearLoginFailures(c.env, email).run();

	if (upgrade) {
		await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
			.bind(await hashPassword(password), user.id)
			.run();
	}

	await createSession(c, user.id);
	return c.json(toMe(user));
});

auth.post("/logout", async (c) => {
	if (c.env.AUTH_MODE === "access") {
		return c.json({ ok: true, redirect: "/cdn-cgi/access/logout" });
	}
	await destroySession(c);
	return c.json({ ok: true });
});

/** Signs out everywhere, this device included. */
auth.post("/logout-all", passwordModeOnly, requireUser, async (c) => {
	await destroyUserSessions(c, c.get("user").id);
	return c.json({ ok: true });
});
