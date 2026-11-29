// A stand-in for Google, for tests and local development only: it signs ID
// tokens with a key made on the spot, so "Continue with Google" can be tested
// end to end without a real Google account. It's used only when
// GOOGLE_CLIENT_ID is "fake" *and* DEV_MAILBOX is "true" (never in production),
// and its sign-in page answers only local requests, like /api/dev/mail.

import { Hono } from "hono";
import {
	exportJWK,
	generateKeyPair,
	type JWTVerifyGetKey,
	SignJWT,
} from "jose";
import { randomToken, sha256Hex, toBase64Url } from "./crypto";
import type { Provider } from "./google";
import { ApiError, clientIp } from "./http";
import type { AppEnv } from "./types";

type Env = AppEnv["Bindings"];

export const FAKE_CLIENT_ID = "fake";
const ISSUER = "https://fake-google.mythings.test";

export const isFakeGoogle = (env: Env) =>
	env.GOOGLE_CLIENT_ID === FAKE_CLIENT_ID && env.DEV_MAILBOX === "true";

let keyPair: ReturnType<typeof generateKeyPair> | undefined;
const keys = () => {
	keyPair ??= generateKeyPair("RS256");
	return keyPair;
};

type Grant = {
	email: string;
	name: string;
	hd?: string;
	emailVerified: boolean;
	nonce: string;
	challenge: string;
	redirectUri: string;
};
const grants = new Map<string, Grant>();

export function fakeGoogle(env: Env): Provider {
	const getKey: JWTVerifyGetKey = async () => (await keys()).publicKey;
	return {
		clientId: FAKE_CLIENT_ID,
		authorizeUrl: `${env.APP_ORIGIN}/api/dev/oidc/authorize`,
		issuers: [ISSUER],
		keys: getKey,
		exchange: async (code, verifier, redirectUri) => {
			const grant = grants.get(code);
			grants.delete(code);
			if (!grant || grant.redirectUri !== redirectUri) throw new Error("code");
			const challenge = toBase64Url(
				new Uint8Array(
					await crypto.subtle.digest(
						"SHA-256",
						new TextEncoder().encode(verifier),
					),
				),
			);
			if (challenge !== grant.challenge) throw new Error("pkce");
			const sub = (await sha256Hex(`fake:${grant.email}`)).slice(0, 21);
			return new SignJWT({
				email: grant.email,
				email_verified: grant.emailVerified,
				name: grant.name,
				nonce: grant.nonce,
				...(grant.hd && { hd: grant.hd }),
			})
				.setProtectedHeader({ alg: "RS256" })
				.setIssuer(ISSUER)
				.setAudience(FAKE_CLIENT_ID)
				.setSubject(sub)
				.setIssuedAt()
				.setExpirationTime("5m")
				.sign((await keys()).privateKey);
		},
	};
}

/** For tests: the public key, as Google would publish it. */
export async function fakeGoogleJwk() {
	return exportJWK((await keys()).publicKey);
}

export const devOidc = new Hono<AppEnv>();

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The fake "choose an account" page. With `email` filled in, it sends the
 * browser back to the app with a code, as Google does. `verified=0` and `hd`
 * imitate an unverified address and a Workspace account.
 */
devOidc.get("/authorize", (c) => {
	const local =
		LOOPBACK_HOSTS.has(new URL(c.req.url).hostname) && clientIp(c) === null;
	if (!isFakeGoogle(c.env) || !local) throw new ApiError(404, "not_found");
	const q = c.req.query();
	const redirectUri = q.redirect_uri ?? "";
	if (!redirectUri.startsWith(`${c.env.APP_ORIGIN}/`))
		throw new ApiError(400, "bad_redirect");
	if (!q.email) {
		const hidden = [
			"redirect_uri",
			"state",
			"nonce",
			"code_challenge",
			"client_id",
		]
			.map(
				(k) =>
					`<input type="hidden" name="${k}" value="${(q[k] ?? "").replace(/"/g, "&quot;")}">`,
			)
			.join("");
		return c.html(`<!doctype html><title>Fake Google</title>
<h1>Fake Google (local testing)</h1>
<form method="get">${hidden}
<label>Email <input name="email" type="email" required></label>
<label>Name <input name="name" value="Fake Person"></label>
<button>Continue</button>
</form>`);
	}
	const code = randomToken();
	grants.set(code, {
		email: q.email,
		name: q.name ?? "Fake Person",
		hd: q.hd,
		emailVerified: q.verified !== "0",
		nonce: q.nonce ?? "",
		challenge: q.code_challenge ?? "",
		redirectUri,
	});
	const back = new URL(redirectUri);
	back.searchParams.set("code", code);
	back.searchParams.set("state", q.state ?? "");
	return c.redirect(back.toString(), 302);
});
