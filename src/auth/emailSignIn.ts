// Signing in by email (SPEC §8): we email a link and a six-digit code.

import type { Me } from "../../shared/schema";
import { api } from "../api";

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Emails a link and a code; resolves to the challenge the code belongs to. */
export async function startEmailSignIn(email: string): Promise<string> {
	const { challengeId } = await api<{ challengeId: string }>(
		"/auth/email/start",
		{ method: "POST", body: { email, tz: timeZone() } },
	);
	return challengeId;
}

/** Signed in, or (someone new) asked for a name before the account is made. */
export type SignedIn = { user: Me } | { needsName: true; email: string };

/** Signs in with the code typed in (or the emailed link's token). */
export function verifyEmailSignIn(
	body: { challengeId: string; code: string } | { token: string },
): Promise<SignedIn> {
	return api<SignedIn>("/auth/email/verify", { method: "POST", body });
}

/** Digits only, at most six: what a code field keeps of what's typed or pasted. */
export const cleanCode = (text: string) => text.replace(/\D/g, "").slice(0, 6);
