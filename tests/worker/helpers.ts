import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { expect } from "vitest";

export const ORIGIN = "https://example.com";

type Options = {
	method?: string;
	body?: unknown;
	/** Sent as-is instead of JSON-encoding `body`. */
	rawBody?: string;
	cookie?: string;
	headers?: Record<string, string>;
};

/** A different client IP per request, so per-IP rate limits don't add up across tests. */
let ipCounter = 0;
const nextIp = () => `198.18.${(ipCounter >> 8) & 255}.${ipCounter++ & 255}`;

export function api(
	path: string,
	{ method = "GET", body, rawBody, cookie, headers }: Options = {},
) {
	return exports.default.fetch(`${ORIGIN}/api${path}`, {
		method,
		// Sign-in with Google answers with redirects; tests look at them.
		redirect: "manual",
		headers: {
			origin: ORIGIN,
			"cf-connecting-ip": nextIp(),
			"content-type": "application/json",
			...(cookie && { cookie }),
			...headers,
		},
		body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
	});
}

let counter = 0;
export function uniqueEmail() {
	return `user-${Date.now()}-${counter++}@example.com`;
}

/** `mt_session=<token>` from a response's Set-Cookie, for sending back. */
export function sessionCookie(res: Response): string {
	const match = res.headers.get("set-cookie")?.match(/mt_session=([^;]*)/);
	expect(match?.[1]).toBeTruthy();
	return `mt_session=${match?.[1]}`;
}

export type SentMail = { to: string; subject: string; text: string };

/** Emails the app sent to an address, newest first (the dev mailbox, which only answers local requests). */
export async function mailTo(email: string): Promise<SentMail[]> {
	const res = await exports.default.fetch(
		`http://localhost/api/dev/mail?to=${encodeURIComponent(email)}`,
	);
	expect(res.status).toBe(200);
	return res.json();
}

/** The newest sign-in email to an address. */
async function latestMail(email: string): Promise<SentMail> {
	const [mail] = await mailTo(email);
	expect(mail).toBeTruthy();
	return mail as SentMail;
}

/** The code in the newest sign-in email to an address. */
export async function emailCode(email: string): Promise<string> {
	const code = (await latestMail(email)).text.match(/code: (\d{6})/)?.[1];
	expect(code).toBeTruthy();
	return code as string;
}

/** The token from the link in the newest sign-in email to an address. */
export async function emailLinkToken(email: string): Promise<string> {
	const token = (await latestMail(email)).text.match(
		/\/email-sign-in\?token=([\w-]+)/,
	)?.[1];
	expect(token).toBeTruthy();
	return token as string;
}

/** Asks for a sign-in email; resolves to the challenge id. */
export async function startEmail(
	email: string,
	extra: { name?: string; tz?: string; cookie?: string } = {},
): Promise<string> {
	const { cookie, ...body } = extra;
	const res = await api("/auth/email/start", {
		method: "POST",
		body: { email, ...body },
		cookie,
	});
	expect(res.status).toBe(202);
	return (await res.json<{ challengeId: string }>()).challengeId;
}

/** Signs in (or up) by email with the emailed code. */
export async function emailSignIn(email: string, cookie?: string) {
	const challengeId = await startEmail(email, { cookie });
	return api("/auth/email/verify", {
		method: "POST",
		body: { challengeId, code: await emailCode(email) },
		cookie,
	});
}

/** Makes an account by email (every account since 2.11.0 is made this way or with Google). */
export async function signup(email = uniqueEmail(), name = "Test User") {
	return emailSignup(email, name);
}

/** `name=value` of a cookie a response sets (any cookie, by name). */
export function cookieFrom(res: Response, name: string): string {
	const all = res.headers.getSetCookie();
	const value = all
		.map((c) => c.match(new RegExp(`^${name}=([^;]*)`))?.[1])
		.find((v) => v);
	expect(value, `${name} in ${all.join(" | ")}`).toBeTruthy();
	return `${name}=${value}`;
}

export const SIGNUP_COOKIE = "__Host-mt_signup";

/** The last step of signing up: the name, sent with the pending sign-up's cookie. */
export function finishSignup(signupCookie: string, name = "Test User") {
	return api("/auth/signup", {
		method: "POST",
		body: { name },
		cookie: signupCookie,
	});
}

/** Makes an account by email: the code, then the name. */
export async function emailSignup(email = uniqueEmail(), name = "Test User") {
	const challengeId = await startEmail(email);
	const verified = await api("/auth/email/verify", {
		method: "POST",
		body: { challengeId, code: await emailCode(email) },
	});
	expect(verified.status).toBe(200);
	expect(await verified.clone().json()).toEqual({ needsName: true, email });
	const res = await finishSignup(cookieFrom(verified, SIGNUP_COOKIE), name);
	expect(res.status).toBe(201);
	return { res, email, cookie: sessionCookie(res) };
}

/** Pretends the last account email to an address went out over a minute ago. */
export async function skipEmailCooldown(email: string): Promise<void> {
	await env.DB.prepare(
		"UPDATE email_sends SET last_sent_at = last_sent_at - 61000 WHERE email = ?",
	)
		.bind(email)
		.run();
}
