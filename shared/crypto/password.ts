// Keys derived on the device from a password or an encryption passphrase
// (SPEC §8.5).
//
// Accounts from before 2.10.0 have a password. The
// server is sent `authKey` in place of the password and stores a hash of it
// as before; `encKey` never leaves the device and unlocks the data key. The
// salt comes from the email, so no request is needed before signing in (and
// none could reveal whether an account exists).

import { fromBase64, toBase64 } from "./envelope";

export const PASSWORD_KDF_ITERATIONS = 600_000;
export const MIN_PASSWORD_LENGTH = 8;

const encoder = new TextEncoder();

export type AccountKeys = {
	/** Sent to the server instead of the password. */
	authKey: string;
	/** Wraps the data key. Never sent anywhere. */
	encKey: CryptoKey;
};

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function deriveAccountKeys(
	email: string,
	password: string,
	iterations = PASSWORD_KDF_ITERATIONS,
): Promise<AccountKeys> {
	const salt = new Uint8Array(
		await crypto.subtle.digest(
			"SHA-256",
			encoder.encode(`mythings/v1/${normalizeEmail(email)}`),
		),
	);
	const passwordKey = await crypto.subtle.importKey(
		"raw",
		encoder.encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const master = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations },
		passwordKey,
		256,
	);
	const hkdf = await crypto.subtle.importKey("raw", master, "HKDF", false, [
		"deriveBits",
		"deriveKey",
	]);
	const empty = new Uint8Array(0);
	const auth = await crypto.subtle.deriveBits(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: empty,
			info: encoder.encode("mythings/auth"),
		},
		hkdf,
		256,
	);
	const encKey = await crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: empty,
			info: encoder.encode("mythings/enc"),
		},
		hkdf,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
	return { authKey: toBase64(new Uint8Array(auth)), encKey };
}

/** Shortest encryption passphrase the app accepts (checked on the device). */
export const MIN_PASSPHRASE_LENGTH = 8;

/** A new random salt for an encryption passphrase, base64. */
export function newPassphraseSalt(): string {
	return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}

/**
 * The key an encryption passphrase seals the data key with (version 2 keys,
 * SPEC §8.5): PBKDF2 with a random salt kept beside the sealed key. Never
 * leaves the device.
 */
export async function derivePassphraseKey(
	passphrase: string,
	salt: string,
	iterations = PASSWORD_KDF_ITERATIONS,
): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey(
		"raw",
		encoder.encode(passphrase),
		"PBKDF2",
		false,
		["deriveKey"],
	);
	return crypto.subtle.deriveKey(
		{
			name: "PBKDF2",
			hash: "SHA-256",
			salt: fromBase64(salt),
			iterations,
		},
		base,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}
