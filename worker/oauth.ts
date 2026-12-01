// "Continue with Google" (SPEC §8): OpenID Connect's authorization code flow
// with PKCE, run entirely on the server. The browser only follows redirects;
// no Google script runs on our pages. A Google account is tied to a mythings
// account by its stable `sub`, never by email alone.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { jwtVerify } from "jose";
import { findUserByEmail } from "./accounts";
import { requireUser } from "./auth";
import { randomToken, toBase64Url } from "./crypto";
import { googleProvider, type Provider } from "./google";
import { ApiError } from "./http";
import {
	createSession,
	endThisSession,
	getSessionUser,
	requireRecentSignIn,
} from "./session";
import { holdSignup } from "./signup";
import type { AppEnv, UserRow } from "./types";

type Env = AppEnv["Bindings"];

/** The sign-in or "connect" in progress, kept in a short-lived cookie between the redirects. */
type Flow = {
	state: string;
	nonce: string;
	verifier: string;
	/** Signing in (or up), or connecting Google to the signed-in account. */
	mode: "signin" | "link";
	userId?: string;
	tz: string;
};

// __Host-: only this exact host can set it, so a sibling subdomain can't plant one.
const FLOW_COOKIE = "__Host-mt_oauth";
const FLOW_TTL_S = 10 * 60;

const callbackUrl = (env: Env) =>
	`${env.APP_ORIGIN}/api/auth/oauth/google/callback`;

async function challengeFor(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(verifier),
	);
	return toBase64Url(new Uint8Array(digest));
}

/** Starts a flow: remembers it in the cookie and returns Google's URL to go to. */
async function begin(
	c: Context<AppEnv>,
	provider: Provider,
	flow: Omit<Flow, "state" | "nonce" | "verifier">,
): Promise<string> {
	const full: Flow = {
		...flow,
		state: randomToken(),
		nonce: randomToken(),
		verifier: randomToken(),
	};
	setCookie(c, FLOW_COOKIE, btoa(JSON.stringify(full)), {
		path: "/",
		httpOnly: true,
		secure: true,
		// Google sends people back with a top-level GET, which Lax allows.
		sameSite: "Lax",
		maxAge: FLOW_TTL_S,
	});
	const url = new URL(provider.authorizeUrl);
	url.search = new URLSearchParams({
		client_id: provider.clientId,
		redirect_uri: callbackUrl(c.env),
		response_type: "code",
		scope: "openid email profile",
		state: full.state,
		nonce: full.nonce,
		code_challenge: await challengeFor(full.verifier),
		code_challenge_method: "S256",
		prompt: "select_account",
	}).toString();
	return url.toString();
}

function readFlow(c: Context<AppEnv>): Flow | null {
	const raw = getCookie(c, FLOW_COOKIE);
	deleteCookie(c, FLOW_COOKIE, { path: "/", secure: true });
	if (!raw) return null;
	try {
		const flow = JSON.parse(atob(raw)) as Flow;
		return typeof flow.state === "string" &&
			typeof flow.nonce === "string" &&
			typeof flow.verifier === "string"
			? flow
			: null;
	} catch {
		return null;
	}
}

const timeZoneOf = (value: string | undefined) => {
	try {
		if (value) {
			new Intl.DateTimeFormat("en-US", { timeZone: value });
			return value;
		}
	} catch {}
	return "UTC";
};

/** Who Google says signed in, after checking the token is really for us. */
type GoogleUser = {
	sub: string;
	email: string;
	name: string | null;
	/** Google is authoritative for this address: a Gmail address or a Workspace account. */
	trusted: boolean;
};

async function verifyIdToken(
	provider: Provider,
	idToken: string,
	nonce: string,
): Promise<GoogleUser | null> {
	try {
		const { payload } = await jwtVerify(idToken, provider.keys, {
			issuer: provider.issuers,
			audience: provider.clientId,
		});
		if (payload.nonce !== nonce) return null;
		if (payload.email_verified !== true) return null;
		const email =
			typeof payload.email === "string" ? payload.email.toLowerCase() : "";
		if (!payload.sub || !email) return null;
		const name =
			typeof payload.name === "string" && payload.name.trim()
				? payload.name.trim().slice(0, 100)
				: null;
		const trusted =
			/@(gmail|googlemail)\.com$/.test(email) || typeof payload.hd === "string";
		return { sub: payload.sub, email, name, trusted };
	} catch {
		return null;
	}
}

function findIdentity(env: Env, sub: string) {
	return env.DB.prepare(
		"SELECT user_id FROM identities WHERE provider = 'google' AND subject = ?",
	)
		.bind(sub)
		.first<{ user_id: string }>();
}

function addIdentity(env: Env, userId: string, google: GoogleUser) {
	const now = Date.now();
	return env.DB.prepare(
		`INSERT INTO identities (provider, subject, user_id, email, created_at, last_used_at)
		 VALUES ('google', ?, ?, ?, ?, ?)
		 ON CONFLICT(provider, subject) DO NOTHING`,
	)
		.bind(google.sub, userId, google.email, now, now)
		.run();
}

export const oauth = new Hono<AppEnv>();

// Behind Cloudflare Access, Access signs people in. Only these paths: this
// app is mounted at /auth beside the other account routes.
oauth.use("/oauth/*", async (c, next) => {
	if (c.env.AUTH_MODE === "access") throw new ApiError(400, "auth_mode_access");
	await next();
});

/** "Continue with Google" on the sign-in page: off to Google. */
oauth.get("/oauth/google/start", async (c) => {
	const provider = googleProvider(c.env);
	if (!provider) throw new ApiError(404, "not_found");
	const url = await begin(c, provider, {
		mode: "signin",
		tz: timeZoneOf(c.req.query("tz")),
	});
	return c.redirect(url, 302);
});

/**
 * "Connect Google" in Settings: needs a recent sign-in, like other changes
 * to how the account is protected. Answers with Google's URL to go to.
 */
oauth.post("/oauth/google/link", requireUser, async (c) => {
	const provider = googleProvider(c.env);
	if (!provider) throw new ApiError(404, "not_found");
	await requireRecentSignIn(c);
	const user = c.get("user");
	const url = await begin(c, provider, {
		mode: "link",
		userId: user.id,
		tz: user.tz,
	});
	return c.json({ url });
});

/** Google sends the person back here, with a code to trade for who they are. */
oauth.get("/oauth/google/callback", async (c) => {
	const provider = googleProvider(c.env);
	const flow = readFlow(c);
	const back = (mode: Flow["mode"] | undefined, outcome: string) =>
		c.redirect(
			mode === "link"
				? `/settings?google=${outcome}#settings-account`
				: `/login?error=${outcome}`,
			303,
		);
	if (!provider || !flow || flow.state !== c.req.query("state"))
		return back(flow?.mode, "google_failed");
	const code = c.req.query("code");
	if (!code)
		return back(
			flow.mode,
			c.req.query("error") === "access_denied"
				? "google_cancelled"
				: "google_failed",
		);

	let google: GoogleUser | null = null;
	try {
		const idToken = await provider.exchange(
			code,
			flow.verifier,
			callbackUrl(c.env),
		);
		google = await verifyIdToken(provider, idToken, flow.nonce);
	} catch (err) {
		console.error("Google sign-in failed", err);
	}
	if (!google) return back(flow.mode, "google_failed");

	const identity = await findIdentity(c.env, google.sub);

	if (flow.mode === "link") {
		const user = await getSessionUser(c);
		if (!user || user.id !== flow.userId) return back("link", "google_failed");
		if (identity && identity.user_id !== user.id)
			return back("link", "google_taken");
		await addIdentity(c.env, user.id, google);
		return back("link", "connected");
	}

	let user: UserRow | null = null;
	if (identity) {
		user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?")
			.bind(identity.user_id)
			.first<UserRow>();
		await c.env.DB.prepare(
			"UPDATE identities SET last_used_at = ?, email = ? WHERE provider = 'google' AND subject = ?",
		)
			.bind(Date.now(), google.email, google.sub)
			.run();
	}
	if (!user) {
		const existing = await findUserByEmail(c.env, google.email);
		// Someone else's account with this address: only when Google is the
		// authority for the address may it be tied to this Google account.
		// Otherwise they sign in by email and connect Google in Settings.
		if (existing && !google.trusted)
			return back("signin", "google_email_in_use");
		if (existing) {
			user = existing;
			await addIdentity(c.env, user.id, google);
		} else {
			// Someone new: the account is made once they confirm a name (worker/signup.ts).
			if (c.env.SIGNUPS_OPEN !== "true")
				return back("signin", "signups_closed");
			await holdSignup(c, {
				email: google.email,
				nameHint: google.name,
				tz: flow.tz,
				google: { sub: google.sub, email: google.email },
			});
			return c.redirect("/welcome", 303);
		}
	}

	await endThisSession(c);
	await createSession(c, user.id);
	return c.redirect("/today", 303);
});

/** The Google account connected to this one, if any. */
oauth.get("/identities", requireUser, async (c) => {
	const rows = await c.env.DB.prepare(
		"SELECT provider, email, created_at FROM identities WHERE user_id = ? ORDER BY created_at",
	)
		.bind(c.get("user").id)
		.all<{ provider: string; email: string; created_at: number }>();
	return c.json(
		rows.results.map((r) => ({
			provider: r.provider,
			email: r.email,
			createdAt: r.created_at,
		})),
	);
});

/** Disconnects Google. Signing in by email always keeps working. */
oauth.delete("/identities/google", requireUser, async (c) => {
	await c.env.DB.prepare(
		"DELETE FROM identities WHERE user_id = ? AND provider = 'google'",
	)
		.bind(c.get("user").id)
		.run();
	return c.json({ ok: true });
});
