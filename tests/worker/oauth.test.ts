import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Me } from "../../shared/schema";
import { sha256Hex } from "../../worker/crypto";
import app from "../../worker/index";
import {
	api,
	emailSignup,
	finishSignup,
	SIGNUP_COOKIE,
	sessionCookie,
	skipEmailCooldown,
	uniqueEmail,
} from "./helpers";

const FLOW = "__Host-mt_oauth";

/** `name=value` of a cookie the response sets. */
function cookieFrom(res: Response, name: string): string {
	const all = res.headers.getSetCookie();
	const match = all
		.map((c) => c.match(new RegExp(`^${name}=([^;]*)`))?.[1])
		.find((v) => v);
	expect(match, `${name} in ${all.join(" | ")}`).toBeTruthy();
	return `${name}=${match}`;
}

const pathOf = (url: string) => {
	const u = new URL(url);
	return `${u.pathname}${u.search}`;
};

type Pick = { email: string; name?: string; hd?: string; verified?: boolean };

/**
 * Goes through the stand-in Google: from the URL our server sent the browser
 * to, choose an account, and come back with a code. Resolves to the callback
 * path (under /api) to open next.
 */
async function chooseAccount(authorizeUrl: string, pick: Pick) {
	const url = new URL(authorizeUrl);
	url.searchParams.set("email", pick.email);
	if (pick.name) url.searchParams.set("name", pick.name);
	if (pick.hd) url.searchParams.set("hd", pick.hd);
	if (pick.verified === false) url.searchParams.set("verified", "0");
	const res = await exports.default.fetch(
		`http://localhost${url.pathname}${url.search}`,
		{ redirect: "manual" },
	);
	expect(res.status).toBe(302);
	return pathOf(res.headers.get("location") ?? "").replace(/^\/api/, "");
}

/** Signs in with Google from the sign-in page; resolves to the final response. */
async function googleSignIn(pick: Pick, tz = "Europe/Berlin") {
	const start = await api(
		`/auth/oauth/google/start?tz=${encodeURIComponent(tz)}`,
	);
	expect(start.status).toBe(302);
	const flow = cookieFrom(start, FLOW);
	const callback = await chooseAccount(
		start.headers.get("location") ?? "",
		pick,
	);
	return api(callback, { cookie: flow });
}

const location = (res: Response) => res.headers.get("location");

async function me(cookie: string): Promise<Me> {
	const res = await api("/me", { cookie });
	expect(res.status).toBe(200);
	return res.json();
}

describe("Continue with Google", () => {
	it("asks someone new for their name before making the account, then signs in to it again", async () => {
		const email = `someone-${Date.now()}@gmail.com`;
		const first = await googleSignIn({ email, name: "Ada Lovelace" });
		expect(first.status).toBe(303);
		expect(location(first)).toBe("/welcome");
		expect(first.headers.get("set-cookie")).not.toMatch(/mt_session=[^;]/);
		const signup = cookieFrom(first, SIGNUP_COOKIE);
		const pending = await api("/auth/signup", { cookie: signup });
		expect(await pending.json()).toEqual({
			email,
			nameHint: "Ada Lovelace",
			google: true,
		});
		const none = await env.DB.prepare("SELECT 1 FROM users WHERE email = ?")
			.bind(email)
			.first();
		expect(none).toBeNull();

		const done = await finishSignup(signup, "Ada");
		expect(done.status).toBe(201);
		const user = await me(sessionCookie(done));
		expect(user).toMatchObject({ email, name: "Ada", tz: "Europe/Berlin" });

		const again = await googleSignIn({ email: email.toUpperCase() });
		expect(location(again)).toBe("/today");
		expect((await me(sessionCookie(again))).id).toBe(user.id);
		const rows = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM users WHERE email = ?",
		)
			.bind(email)
			.first<{ n: number }>();
		expect(rows?.n).toBe(1);
	});

	it("adds Google to an existing account when Google is the authority for its address", async () => {
		for (const [email, hd] of [
			[`gmailer-${Date.now()}@gmail.com`, undefined],
			[uniqueEmail(), "example.com"],
		] as const) {
			const { cookie } = await emailSignup(email);
			const id = (await me(cookie)).id;
			const res = await googleSignIn({ email, hd });
			expect(location(res)).toBe("/today");
			expect((await me(sessionCookie(res))).id).toBe(id);
		}
	});

	it("won't take over an account whose address Google isn't the authority for", async () => {
		const { email } = await emailSignup();
		const res = await googleSignIn({ email });
		expect(res.status).toBe(303);
		expect(location(res)).toBe("/login?error=google_email_in_use");
		expect(res.headers.get("set-cookie")).not.toMatch(/mt_session=[^;]/);
		const linked = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM identities i JOIN users u ON u.id = i.user_id WHERE u.email = ?",
		)
			.bind(email)
			.first<{ n: number }>();
		expect(linked?.n).toBe(0);
	});

	it("refuses an unverified address", async () => {
		const res = await googleSignIn({
			email: `unverified-${Date.now()}@gmail.com`,
			verified: false,
		});
		expect(location(res)).toBe("/login?error=google_failed");
	});

	it("checks the state, and uses each code once", async () => {
		const start = await api("/auth/oauth/google/start");
		const flow = cookieFrom(start, FLOW);
		const callback = await chooseAccount(start.headers.get("location") ?? "", {
			email: `state-${Date.now()}@gmail.com`,
		});
		// No flow cookie (another browser), or a different flow's state.
		expect(location(await api(callback))).toBe("/login?error=google_failed");
		const other = cookieFrom(await api("/auth/oauth/google/start"), FLOW);
		expect(location(await api(callback, { cookie: other }))).toBe(
			"/login?error=google_failed",
		);
		// The right cookie gets through, once: the code is spent after that.
		expect(location(await api(callback, { cookie: flow }))).toBe("/welcome");
		expect(location(await api(callback, { cookie: flow }))).toBe(
			"/login?error=google_failed",
		);
	});

	it("says when the person cancelled at Google", async () => {
		const start = await api("/auth/oauth/google/start");
		const flow = cookieFrom(start, FLOW);
		const state = new URL(start.headers.get("location") ?? "").searchParams.get(
			"state",
		);
		const res = await api(
			`/auth/oauth/google/callback?error=access_denied&state=${state}`,
			{ cookie: flow },
		);
		expect(location(res)).toBe("/login?error=google_cancelled");
	});

	it("asks Google for the basics only, with PKCE and a nonce", async () => {
		const start = await api("/auth/oauth/google/start");
		const url = new URL(start.headers.get("location") ?? "");
		expect(url.searchParams.get("scope")).toBe("openid email profile");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.get("nonce")).toBeTruthy();
		expect(url.searchParams.get("redirect_uri")).toMatch(
			/\/api\/auth\/oauth\/google\/callback$/,
		);
		const set = start.headers.getSetCookie().join(";");
		expect(set).toMatch(/HttpOnly/i);
		expect(set).toMatch(/Secure/i);
		expect(set).toMatch(/SameSite=Lax/i);
	});
});

describe("connecting Google in Settings", () => {
	async function link(cookie: string, pick: Pick) {
		const res = await api("/auth/oauth/google/link", {
			method: "POST",
			cookie,
		});
		expect(res.status).toBe(200);
		const { url } = await res.json<{ url: string }>();
		const flow = cookieFrom(res, FLOW);
		const callback = await chooseAccount(url, pick);
		return api(callback, { cookie: `${cookie}; ${flow}` });
	}

	it("connects, lists, signs in with it, and disconnects", async () => {
		const { cookie, email } = await emailSignup();
		const googleEmail = `linked-${Date.now()}@gmail.com`;
		const res = await link(cookie, { email: googleEmail });
		expect(location(res)).toBe("/settings?google=connected#settings-account");
		const list = await api("/auth/identities", { cookie });
		expect(await list.json()).toEqual([
			{ provider: "google", email: googleEmail, createdAt: expect.any(Number) },
		]);

		// A different address at Google still signs in to this account.
		const signIn = await googleSignIn({ email: googleEmail });
		expect((await me(sessionCookie(signIn))).email).toBe(email);

		const off = await api("/auth/identities/google", {
			method: "DELETE",
			cookie,
		});
		expect(off.status).toBe(200);
		expect(await (await api("/auth/identities", { cookie })).json()).toEqual(
			[],
		);
	});

	it("won't connect a Google account that belongs to another account", async () => {
		const googleEmail = `taken-${Date.now()}@gmail.com`;
		const first = await googleSignIn({ email: googleEmail });
		await finishSignup(cookieFrom(first, SIGNUP_COOKIE), "Taken");
		const { cookie } = await emailSignup();
		const res = await link(cookie, { email: googleEmail });
		expect(location(res)).toBe(
			"/settings?google=google_taken#settings-account",
		);
	});

	it("needs a recent sign-in", async () => {
		const { cookie, email } = await emailSignup();
		await env.DB.prepare(
			"UPDATE sessions SET created_at = created_at - 660000 WHERE token_hash = ?",
		)
			.bind(await sha256Hex(cookie.split("=")[1] ?? ""))
			.run();
		const res = await api("/auth/oauth/google/link", {
			method: "POST",
			cookie,
		});
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual({ error: "reauth_required" });
		await skipEmailCooldown(email);
	});
});

describe("the stand-in Google", () => {
	it("answers only local requests", async () => {
		const res = await api("/dev/oidc/authorize?email=a@b.c");
		expect(res.status).toBe(404);
	});

	it("isn't there, and the button is hidden, without a Google client", async () => {
		const noGoogle = { ...env, GOOGLE_CLIENT_ID: "" };
		const config = await app.request("/api/auth/config", {}, noGoogle);
		expect(await config.json()).toMatchObject({ providers: [] });
		const start = await app.request(
			"/api/auth/oauth/google/start",
			{},
			noGoogle,
		);
		expect(start.status).toBe(404);
	});
});
