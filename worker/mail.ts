// Transactional email through Cloudflare Email Sending (the EMAIL binding).
// The sender domain is onboarded in the dashboard (Email Service → Email Sending).

import type { AppEnv } from "./types";

type Env = AppEnv["Bindings"];

export type Mail = { to: string; subject: string; text: string; html: string };

/**
 * Local development only (DEV_MAILBOX=true in .dev.vars): mail is kept here
 * instead of sent, and GET /api/dev/mail shows it to local requests only.
 * Production never sets it.
 */
const devMailbox: Mail[] = [];

export function devMail(env: Env): Mail[] | null {
	return env.DEV_MAILBOX === "true" ? devMailbox : null;
}

export async function sendMail(env: Env, mail: Mail): Promise<void> {
	const mailbox = devMail(env);
	if (mailbox) {
		mailbox.push(mail);
		console.log(`[dev mail] to ${mail.to}: ${mail.subject}\n${mail.text}`);
		return;
	}
	await env.EMAIL.send({
		from: { email: env.MAIL_FROM, name: "mythings" },
		to: mail.to,
		subject: mail.subject,
		text: mail.text,
		html: mail.html,
	});
}

const escapeHtml = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(c) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				c
			] as string,
	);

const page = (
	heading: string,
	intro: string,
	code: string,
	button: { url: string; label: string },
	footer: string,
) => `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1d1d1f">
<table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:32px">
<tr><td>
<h1 style="margin:0 0 16px;font-size:20px">${heading}</h1>
<p style="margin:0 0 24px;line-height:1.5">${intro}</p>
<p style="margin:0 0 24px"><a href="${button.url}" style="display:inline-block;background:#2f63e6;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${button.label}</a></p>
<p style="margin:0 0 8px;line-height:1.5">Or enter this code where you asked for it:</p>
<p style="margin:0 0 24px;font-size:28px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${code}</p>
<p style="margin:0;font-size:13px;color:#5f5f64;line-height:1.5">${footer}</p>
</td></tr></table></body></html>`;

/**
 * Signing in by email: a link and a code, either of which works once, for
 * 15 minutes (EMAIL_CHALLENGE_TTL_MS).
 */
export function signInMail(to: string, link: string, code: string): Mail {
	const footer =
		"Never share this code. mythings will never ask you for it. If you didn't try to sign in, ignore this email; nobody can sign in without it.";
	return {
		to,
		subject: `${code} is your mythings sign-in code`,
		text: `Sign in to mythings with this link:
${link}

Or enter this code: ${code}

The link and the code work once, for 15 minutes.

${footer}`,
		html: page(
			"Sign in to mythings",
			"Use the button or the code below to sign in. They work once, for 15 minutes.",
			code,
			{ url: escapeHtml(link), label: "Sign in" },
			footer,
		),
	};
}

/** Like signInMail, for an address with no account yet: using it creates one. */
export function finishSignupMail(to: string, link: string, code: string): Mail {
	const footer =
		"Never share this code. mythings will never ask you for it. If you didn't try to sign up, ignore this email; no account is created.";
	return {
		to,
		subject: `${code} is your code to finish signing up for mythings`,
		text: `Welcome to mythings! Finish creating your account with this link:
${link}

Or enter this code: ${code}

The link and the code work once, for 15 minutes.

${footer}`,
		html: page(
			"Finish creating your account",
			"Welcome to mythings! Use the button or the code below to confirm your email and finish creating your account. They work once, for 15 minutes.",
			code,
			{ url: escapeHtml(link), label: "Create my account" },
			footer,
		),
	};
}

/**
 * Sent instead of a sign-in email to an address with no account while
 * sign-ups are closed, so the answer looks the same either way.
 */
export function noAccountMail(to: string): Mail {
	return {
		to,
		subject: "No mythings account for this email",
		text: `Someone (hopefully you) tried to sign in to mythings with this email, but there's no account for it, and this server isn't taking new sign-ups.

If you have an account under a different email, sign in with that one. If this wasn't you, ignore this email.`,
		html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1d1d1f">
<table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:32px">
<tr><td>
<h1 style="margin:0 0 16px;font-size:20px">No account for this email</h1>
<p style="margin:0 0 24px;line-height:1.5">Someone (hopefully you) tried to sign in to mythings with this email, but there's no account for it, and this server isn't taking new sign-ups. If you have an account under a different email, sign in with that one.</p>
<p style="margin:0;font-size:13px;color:#5f5f64;line-height:1.5">If this wasn't you, ignore this email.</p>
</td></tr></table></body></html>`,
	};
}
