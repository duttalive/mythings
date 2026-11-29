// Which OpenID provider "Continue with Google" talks to: Google itself, or
// the local stand-in used by tests (worker/dev-oidc.ts).

import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { fakeGoogle, isFakeGoogle } from "./dev-oidc";
import type { AppEnv } from "./types";

type Env = AppEnv["Bindings"];

/** How to talk to an OpenID provider: the real Google, or the local fake in tests. */
export type Provider = {
	clientId: string;
	authorizeUrl: string;
	issuers: string[];
	keys: JWTVerifyGetKey;
	/** Trades the code for the ID token (a JWT). */
	exchange: (
		code: string,
		verifier: string,
		redirectUri: string,
	) => Promise<string>;
};

let googleKeys: JWTVerifyGetKey | undefined;

/** Google, if this deployment has a client ID and secret; null otherwise. */
export function googleProvider(env: Env): Provider | null {
	const clientId = env.GOOGLE_CLIENT_ID;
	const secret = env.GOOGLE_CLIENT_SECRET;
	if (!clientId || !secret) return null;
	if (isFakeGoogle(env)) return fakeGoogle(env);
	googleKeys ??= createRemoteJWKSet(
		new URL("https://www.googleapis.com/oauth2/v3/certs"),
	);
	return {
		clientId,
		authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
		issuers: ["https://accounts.google.com", "accounts.google.com"],
		keys: googleKeys,
		exchange: async (code, verifier, redirectUri) => {
			const res = await fetch("https://oauth2.googleapis.com/token", {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					code,
					client_id: clientId,
					client_secret: secret,
					redirect_uri: redirectUri,
					grant_type: "authorization_code",
					code_verifier: verifier,
				}),
			});
			const body = (await res.json().catch(() => ({}))) as {
				id_token?: string;
			};
			if (!res.ok || !body.id_token) throw new Error(`token ${res.status}`);
			return body.id_token;
		},
	};
}
