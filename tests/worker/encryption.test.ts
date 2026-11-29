import { env } from "cloudflare:test";
import { ulid } from "ulid";
import { describe, expect, it } from "vitest";
import {
	encryptText,
	generateDataKey,
	toBase64,
} from "../../shared/crypto/envelope";
import { deriveAccountKeys } from "../../shared/crypto/password";
import type { Me, PushResult } from "../../shared/schema";
import { hashPassword, sha256Hex } from "../../worker/crypto";
import {
	api,
	emailSignIn,
	emailSignup,
	PASSWORD,
	sessionCookie,
	signup,
	skipEmailCooldown,
	uniqueEmail,
} from "./helpers";

// Fewer iterations: the derivation itself isn't what's tested here.
const keysFor = (email: string, password = PASSWORD) =>
	deriveAccountKeys(email, password, 1000);

const wrapped = () => toBase64(crypto.getRandomValues(new Uint8Array(60)));

function upsertTodo(title: string) {
	return {
		opId: ulid(),
		entity: "todo",
		entityId: ulid(),
		kind: "upsert",
		patch: { title },
		clientTs: Date.now(),
	};
}

async function push(cookie: string, ...ops: unknown[]): Promise<PushResult> {
	const res = await api("/sync/push", {
		method: "POST",
		cookie,
		body: { ops },
	});
	expect(res.status).toBe(200);
	return res.json();
}

describe("password keys", () => {
	it("upgrade an account that still has a hash of the password itself", async () => {
		const { email } = await signup();
		// As if the account was last used before 2.0.0.
		await env.DB.prepare("UPDATE users SET password_hash = ? WHERE email = ?")
			.bind(await hashPassword("old password 1"), email)
			.run();
		const keys = await keysFor(email, "old password 1");

		const without = await api("/auth/login", {
			method: "POST",
			body: { email, password: keys.authKey },
		});
		expect(without.status).toBe(401);

		const upgraded = await api("/auth/login", {
			method: "POST",
			body: { email, password: keys.authKey, legacyPassword: "old password 1" },
		});
		expect(upgraded.status).toBe(200);

		// From now on the key alone works, and the password itself no longer does.
		const after = await api("/auth/login", {
			method: "POST",
			body: { email, password: keys.authKey },
		});
		expect(after.status).toBe(200);
		const old = await api("/auth/login", {
			method: "POST",
			body: { email, password: "old password 1" },
		});
		expect(old.status).toBe(401);
	});

	it("answer an unknown email the same way", async () => {
		const res = await api("/auth/login", {
			method: "POST",
			body: {
				email: uniqueEmail(),
				password: "x".repeat(44),
				legacyPassword: "anything",
			},
		});
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ error: "invalid_credentials" });
	});
});

/** Makes the session as old as one from 11 minutes ago, no longer a recent sign-in. */
async function ageSession(cookie: string) {
	const token = cookie.split("=")[1] ?? "";
	await env.DB.prepare(
		"UPDATE sessions SET created_at = created_at - 660000 WHERE token_hash = ?",
	)
		.bind(await sha256Hex(token))
		.run();
}

const bundleV2 = () => ({
	version: 2,
	passphraseSalt: toBase64(crypto.getRandomValues(new Uint8Array(16))),
	wrappedByPassword: wrapped(),
	wrappedByRecovery: wrapped(),
});

describe("encryption keys", () => {
	async function encryptedAccount() {
		const account = await emailSignup();
		const res = await api("/keys", {
			method: "PUT",
			cookie: account.cookie,
			body: bundleV2(),
		});
		expect(res.status).toBe(200);
		expect(((await res.json()) as Me).encrypted).toBe(true);
		return account;
	}

	it("need a recent sign-in to turn encryption on", async () => {
		const { cookie, email } = await emailSignup();
		await ageSession(cookie);
		const stale = await api("/keys", {
			method: "PUT",
			cookie,
			body: bundleV2(),
		});
		expect(stale.status).toBe(403);
		expect(await stale.json()).toEqual({ error: "reauth_required" });
		expect((await api("/keys", { cookie })).status).toBe(404);

		// Confirming with an emailed code replaces the session with a fresh one.
		await skipEmailCooldown(email);
		const again = await emailSignIn(email, cookie);
		expect(again.status).toBe(200);
		const fresh = sessionCookie(again);
		expect((await api("/me", { cookie })).status).toBe(401);
		const ok = await api("/keys", {
			method: "PUT",
			cookie: fresh,
			body: bundleV2(),
		});
		expect(ok.status).toBe(200);
	});

	it("are stored sealed and returned to the account's devices", async () => {
		const { cookie } = await encryptedAccount();
		const res = await api("/keys", { cookie });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			version: 2,
			passphraseSalt: expect.any(String),
		});
		const me = (await (await api("/me", { cookie })).json()) as Me;
		expect(me.encrypted).toBe(true);
		expect(me.hasPassword).toBe(false);
	});

	it("keep version 1 keys (sealed with the password) as they are", async () => {
		const { cookie } = await signup();
		const v1 = {
			version: 1,
			wrappedByPassword: wrapped(),
			wrappedByRecovery: wrapped(),
		};
		expect(
			(await api("/keys", { method: "PUT", cookie, body: v1 })).status,
		).toBe(200);
		expect(await (await api("/keys", { cookie })).json()).toEqual(v1);
		// A version 1 bundle has no salt; a version 2 one needs it.
		const bad = await api("/keys", {
			method: "PUT",
			cookie,
			body: { ...v1, version: 2 },
		});
		expect(bad.status).toBe(400);
	});

	it("make the server refuse plain text and keep encrypted text", async () => {
		const { cookie } = await encryptedAccount();
		const plain = await push(cookie, upsertTodo("Buy milk"));
		expect(plain.errors[0]?.code).toBe("encryption_required");

		const key = await generateDataKey();
		const sealed = await encryptText(key, "Buy milk", "todo.title");
		const ok = await push(cookie, upsertTodo(sealed));
		expect(ok.errors).toEqual([]);
		expect(ok.rows[0]?.row).toMatchObject({ title: sealed });
		expect(JSON.stringify(ok)).not.toContain("Buy milk");
	});

	it("move to a new passphrase, and encryption can be turned off", async () => {
		const { cookie } = await encryptedAccount();
		const next = bundleV2();
		const rewrap = await api("/keys/rewrap", {
			method: "POST",
			cookie,
			body: {
				version: 2,
				passphraseSalt: next.passphraseSalt,
				wrappedByPassword: next.wrappedByPassword,
			},
		});
		expect(rewrap.status).toBe(200);
		expect(await (await api("/keys", { cookie })).json()).toMatchObject({
			passphraseSalt: next.passphraseSalt,
			wrappedByPassword: next.wrappedByPassword,
		});

		const off = await api("/keys/disable", { method: "POST", cookie });
		expect(off.status).toBe(200);
		expect(((await off.json()) as Me).encrypted).toBe(false);
		const plain = await push(cookie, upsertTodo("Plain again"));
		expect(plain.errors).toEqual([]);
	});

	it("need a recent sign-in to change the passphrase or turn encryption off", async () => {
		const { cookie } = await encryptedAccount();
		await ageSession(cookie);
		const next = bundleV2();
		const rewrap = await api("/keys/rewrap", {
			method: "POST",
			cookie,
			body: {
				version: 2,
				passphraseSalt: next.passphraseSalt,
				wrappedByPassword: next.wrappedByPassword,
			},
		});
		expect(rewrap.status).toBe(403);
		const off = await api("/keys/disable", { method: "POST", cookie });
		expect(off.status).toBe(403);
		const me = (await (await api("/me", { cookie })).json()) as Me;
		expect(me.encrypted).toBe(true);
	});

	it("sign in with the derived key on an account with a password", async () => {
		const email = uniqueEmail();
		const keys = await keysFor(email);
		await signup(email, keys.authKey);
		const login = await api("/auth/login", {
			method: "POST",
			body: { email, password: keys.authKey },
		});
		expect(login.status).toBe(200);
		expect(sessionCookie(login)).toBeTruthy();
	});
});
