import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { getAccessUser } from "./access";
import { googleProvider } from "./google";
import { ApiError } from "./http";
import { destroySession, destroyUserSessions, getSessionUser } from "./session";
import { type AppEnv, toMe } from "./types";

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
	const row =
		c.env.AUTH_MODE === "access"
			? await getAccessUser(c)
			: await getSessionUser(c);
	if (!row) throw new ApiError(401, "unauthorized");
	c.set("user", toMe(row));
	await next();
});

/** Rejects account routes that make no sense behind Cloudflare Access. */
const passwordModeOnly = createMiddleware<AppEnv>(async (c, next) => {
	if (c.env.AUTH_MODE === "access") throw new ApiError(400, "auth_mode_access");
	await next();
});

export const auth = new Hono<AppEnv>();

export { clientIp } from "./http";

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

/** How this server signs people in: the mode, whether sign-ups are open, and other sign-in providers. */
auth.get("/config", (c) =>
	c.json({
		mode: c.env.AUTH_MODE,
		signupsOpen: c.env.SIGNUPS_OPEN === "true",
		providers: googleProvider(c.env) ? ["google"] : [],
	}),
);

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
