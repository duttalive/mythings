import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Me } from "../../shared/schema";
import { MAX_CODE_ATTEMPTS, newCode } from "../../worker/email-signin";
import app from "../../worker/index";
import {
	api,
	cookieFrom,
	emailCode,
	emailLinkToken,
	emailSignup,
	finishSignup,
	mailTo,
	SIGNUP_COOKIE,
	sessionCookie,
	skipEmailCooldown,
	startEmail,
	uniqueEmail,
} from "./helpers";

type Verified = { user: Me };

const verify = (body: object, cookie?: string) =>
	api("/auth/email/verify", { method: "POST", body, cookie });

describe("email sign-in", () => {
	it("answers the same for new and existing addresses, with a different email", async () => {
		const { email: existing } = await emailSignup();
		await skipEmailCooldown(existing);
		const fresh = uniqueEmail();
		for (const email of [existing, fresh]) {
			const res = await api("/auth/email/start", {
				method: "POST",
				body: { email },
			});
			expect(res.status).toBe(202);
			expect(Object.keys(await res.json())).toEqual(["challengeId"]);
		}
		const [signIn] = await mailTo(existing);
		const [finish] = await mailTo(fresh);
		for (const mail of [signIn, finish]) {
			// The same subject either way, so a glance at the inbox doesn't tell.
			expect(mail?.subject).toMatch(/^\d{6} is your mythings code$/);
			expect(mail?.text).toContain("/email-sign-in?token=");
			expect(mail?.text).toMatch(/code: \d{6}/);
		}
		expect(signIn?.text).toContain("Sign in to mythings");
		expect(finish?.text).toContain("Create your account");
	});

	it("signs in to an existing account with the code, without creating another", async () => {
		const { email, res: first } = await emailSignup();
		const id = ((await first.json()) as Verified).user.id;
		await skipEmailCooldown(email);
		const challengeId = await startEmail(email.toUpperCase());
		const res = await verify({ challengeId, code: await emailCode(email) });
		expect(res.status).toBe(200);
		const body = (await res.json()) as Verified;
		expect(body.user.id).toBe(id);
		expect((await api("/me", { cookie: sessionCookie(res) })).status).toBe(200);
	});

	it("signs in with the link, which opening the page doesn't use up", async () => {
		const email = uniqueEmail();
		await startEmail(email);
		const token = await emailLinkToken(email);
		for (let i = 0; i < 2; i++) {
			const link = await api("/auth/email/link", {
				method: "POST",
				body: { token },
			});
			expect(await link.json()).toEqual({ email });
		}
		const res = await verify({ token });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ needsName: true, email });

		const again = await verify({ token });
		expect(again.status).toBe(400);
		expect(await again.json()).toEqual({ error: "link_expired" });
	});

	it("uses the code up once the link is used, and the other way round", async () => {
		const email = uniqueEmail();
		const challengeId = await startEmail(email);
		const code = await emailCode(email);
		const token = await emailLinkToken(email);
		expect((await verify({ challengeId, code })).status).toBe(200);
		expect((await verify({ token })).status).toBe(400);
		expect((await verify({ challengeId, code })).status).toBe(400);
	});

	it("allows a few wrong codes, then uses the challenge up", async () => {
		const email = uniqueEmail();
		const challengeId = await startEmail(email);
		const code = await emailCode(email);
		const wrong = code === "000000" ? "000001" : "000000";
		for (let i = 1; i < MAX_CODE_ATTEMPTS; i++) {
			const res = await verify({ challengeId, code: wrong });
			expect(await res.json()).toEqual({ error: "wrong_code" });
		}
		const last = await verify({ challengeId, code: wrong });
		expect(await last.json()).toEqual({ error: "code_expired" });
		const right = await verify({ challengeId, code });
		expect(right.status).toBe(400);
		expect(await right.json()).toEqual({ error: "code_expired" });
		const users = await env.DB.prepare("SELECT 1 FROM users WHERE email = ?")
			.bind(email)
			.first();
		expect(users).toBeNull();
	});

	it("replaces the challenge when asked again", async () => {
		const email = uniqueEmail();
		const first = await startEmail(email);
		const oldCode = await emailCode(email);
		const oldToken = await emailLinkToken(email);
		await skipEmailCooldown(email);
		const second = await startEmail(email);
		expect(second).not.toBe(first);
		expect((await verify({ challengeId: first, code: oldCode })).status).toBe(
			400,
		);
		expect((await verify({ token: oldToken })).status).toBe(400);
		expect(
			(await verify({ challengeId: second, code: await emailCode(email) }))
				.status,
		).toBe(200);
	});

	it("expires codes and links", async () => {
		const email = uniqueEmail();
		const challengeId = await startEmail(email);
		await env.DB.prepare(
			"UPDATE email_challenges SET expires_at = ? WHERE email = ?",
		)
			.bind(Date.now() - 1, email)
			.run();
		const res = await verify({ challengeId, code: await emailCode(email) });
		expect(await res.json()).toEqual({ error: "code_expired" });
		const link = await verify({ token: await emailLinkToken(email) });
		expect(await link.json()).toEqual({ error: "link_expired" });
	});

	it("keeps only hashes of the code and the link", async () => {
		const email = uniqueEmail();
		await startEmail(email);
		const row = await env.DB.prepare(
			"SELECT code_hash, link_hash FROM email_challenges WHERE email = ?",
		)
			.bind(email)
			.first<{ code_hash: string; link_hash: string }>();
		const code = await emailCode(email);
		const token = await emailLinkToken(email);
		expect(JSON.stringify(row)).not.toContain(code);
		expect(JSON.stringify(row)).not.toContain(token);
	});

	it("waits a minute between emails to one address", async () => {
		const email = uniqueEmail();
		await startEmail(email);
		const res = await api("/auth/email/start", {
			method: "POST",
			body: { email },
		});
		expect(res.status).toBe(429);
		expect(await res.json()).toEqual({ error: "too_many_attempts" });
	});

	it("replaces the session it's used from, for confirming it's you", async () => {
		const { email, cookie } = await emailSignup();
		await skipEmailCooldown(email);
		const challengeId = await startEmail(email);
		const res = await verify(
			{ challengeId, code: await emailCode(email) },
			cookie,
		);
		expect(res.status).toBe(200);
		expect((await api("/me", { cookie })).status).toBe(401);
		expect((await api("/me", { cookie: sessionCookie(res) })).status).toBe(200);
	});

	it("tells an unknown address there's no account while sign-ups are closed", async () => {
		const email = uniqueEmail();
		const res = await app.request(
			"/api/auth/email/start",
			{
				method: "POST",
				headers: {
					origin: "http://localhost",
					"content-type": "application/json",
				},
				body: JSON.stringify({ email }),
			},
			{ ...env, SIGNUPS_OPEN: "false" },
		);
		expect(res.status).toBe(202);
		const [mail] = await mailTo(email);
		expect(mail?.subject).toBe("There's no mythings account for this email");
		expect(mail?.text).not.toMatch(/\d{6}/);
	});
});

describe("codes", () => {
	it("are six digits", () => {
		for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
	});
});

describe("the name step for someone new", () => {
	async function verified(email = uniqueEmail()) {
		const challengeId = await startEmail(email);
		const res = await verify({ challengeId, code: await emailCode(email) });
		expect(res.status).toBe(200);
		return { email, signup: cookieFrom(res, SIGNUP_COOKIE), res };
	}

	it("makes no account until a name is given, and doesn't sign in yet", async () => {
		const { email, res } = await verified();
		expect(res.headers.get("set-cookie")).not.toMatch(/mt_session=[^;]/);
		const users = await env.DB.prepare("SELECT 1 FROM users WHERE email = ?")
			.bind(email)
			.first();
		expect(users).toBeNull();
	});

	it("shows whose sign-up it is, then needs a name", async () => {
		const { email, signup } = await verified();
		const pending = await api("/auth/signup", { cookie: signup });
		expect(await pending.json()).toEqual({
			email,
			nameHint: null,
			google: false,
		});
		const blank = await finishSignup(signup, "   ");
		expect(blank.status).toBe(400);
		const done = await finishSignup(signup, " Ada Lovelace ");
		expect(done.status).toBe(201);
		const body = (await done.json()) as Verified;
		expect(body.user).toMatchObject({ email, name: "Ada Lovelace" });
		expect((await api("/me", { cookie: sessionCookie(done) })).status).toBe(
			200,
		);
		// Used up.
		expect((await finishSignup(signup, "Again")).status).toBe(404);
	});

	it("needs the cookie from the browser that verified, and expires", async () => {
		expect((await finishSignup("__Host-mt_signup=nope", "Ada")).status).toBe(
			404,
		);
		const { signup } = await verified();
		await env.DB.prepare("UPDATE signup_tickets SET expires_at = ?")
			.bind(Date.now() - 1)
			.run();
		const late = await finishSignup(signup, "Ada");
		expect(late.status).toBe(404);
		expect(await late.json()).toEqual({ error: "signup_expired" });
	});

	it("can be abandoned with Start over", async () => {
		const { signup } = await verified();
		expect(
			(await api("/auth/signup", { method: "DELETE", cookie: signup })).status,
		).toBe(200);
		expect((await finishSignup(signup, "Ada")).status).toBe(404);
	});

	it("keeps only a hash of the sign-up's token", async () => {
		const { signup } = await verified();
		const token = signup.split("=")[1] ?? "";
		const raw = await env.DB.prepare(
			"SELECT 1 FROM signup_tickets WHERE token_hash = ?",
		)
			.bind(token)
			.first();
		expect(raw).toBeNull();
	});
});
