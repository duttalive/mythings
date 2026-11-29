// Account-level encryption flows (SPEC §8.5): the encryption passphrase,
// turning encryption on and off, unlocking a device, the recovery key.

import {
	generateDataKey,
	unwrapKey,
	wrapKey,
} from "../../shared/crypto/envelope";
import {
	deriveAccountKeys,
	derivePassphraseKey,
	MIN_PASSPHRASE_LENGTH,
	newPassphraseSalt,
} from "../../shared/crypto/password";
import type { KeyBundle, Me } from "../../shared/schema";
import { api } from "../api";
import {
	forgetDeviceKey,
	loadDeviceRecord,
	saveDeviceKey,
	savePasscodeKey,
	usableKey,
} from "./deviceKeys";
import { getCryptoState, setEncrypted, setKey } from "./session";

/** Seals under the passphrase (once the password, hence the name). */
const PASSWORD_AAD = "dk.password";
const RECOVERY_AAD = "dk.recovery";

// ---------------------------------------------------------------------------
// Recovery key: 20 random bytes as 32 letters and digits, in groups of four.

const BASE32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function encodeRecovery(bytes: Uint8Array): string {
	let bits = 0;
	let value = 0;
	let out = "";
	for (const byte of bytes) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			out += BASE32[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
	return out.match(/.{1,4}/g)?.join("-") ?? out;
}

function decodeRecovery(text: string): Uint8Array<ArrayBuffer> | null {
	const clean = text.toUpperCase().replace(/[\s-]/g, "");
	if (clean.length !== 32) return null;
	let bits = 0;
	let value = 0;
	const out: number[] = [];
	for (const char of clean) {
		const index = BASE32.indexOf(char);
		if (index < 0) return null;
		value = ((value << 5) | index) & 0xffff;
		bits += 5;
		if (bits >= 8) {
			out.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}
	return new Uint8Array(out.slice(0, 20));
}

async function recoveryKek(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
		"deriveKey",
	]);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: new Uint8Array(0),
			info: new TextEncoder().encode("mythings/recovery"),
		},
		base,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

export function newRecoveryKey(): string {
	return encodeRecovery(crypto.getRandomValues(new Uint8Array(20)));
}

export const isRecoveryKey = (text: string) => decodeRecovery(text) !== null;

// ---------------------------------------------------------------------------
// Keys on this device

async function rawOf(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(
		(await crypto.subtle.exportKey("raw", key)) as ArrayBuffer,
	);
}

/** Keeps the key on this device (behind its passcode, if it has one) and opens it. */
async function keepOnDevice(
	userId: string,
	raw: Uint8Array<ArrayBuffer>,
	passcode?: string,
) {
	const record = await loadDeviceRecord(userId);
	if (passcode) await savePasscodeKey(userId, raw, passcode);
	else if (record?.mode !== "passcode") await saveDeviceKey(userId, raw);
	setKey(await usableKey(raw), passcode ? true : record?.mode === "passcode");
}

export class PassphraseTooShort extends Error {}
export class WrongPassphrase extends Error {}
export class WrongRecoveryKey extends Error {}

/** A new passphrase's salt and key (checks its length first: nobody else can). */
async function newPassphrase(passphrase: string) {
	if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new PassphraseTooShort();
	const passphraseSalt = newPassphraseSalt();
	return {
		passphraseSalt,
		key: await derivePassphraseKey(passphrase, passphraseSalt),
	};
}

async function sealForRecovery(raw: Uint8Array<ArrayBuffer>, recovery: string) {
	const bytes = decodeRecovery(recovery);
	if (!bytes) throw new Error("Bad recovery key");
	return wrapKey(raw, await recoveryKek(bytes), RECOVERY_AAD);
}

async function fetchBundle(): Promise<KeyBundle> {
	return api<KeyBundle>("/keys");
}

/** The key a typed passphrase gives for these keys (version 1: from the email). */
async function passphraseKek(
	email: string,
	bundle: KeyBundle,
	passphrase: string,
): Promise<CryptoKey> {
	return bundle.version === 2
		? derivePassphraseKey(passphrase, bundle.passphraseSalt)
		: (await deriveAccountKeys(email, passphrase)).encKey;
}

/**
 * Turns encryption on (or replaces the keys, for `newDataKey`: starting
 * over) with a new passphrase and a recovery key the person has already
 * saved. Existing text is encrypted by `reconcileEncryption` once this
 * returns. Needs a recent sign-in (`reauth_required`).
 */
export async function enableEncryption(
	user: Me,
	passphrase: string,
	recovery: string,
	options: { newDataKey?: boolean } = {},
): Promise<Me> {
	const { passphraseSalt, key } = await newPassphrase(passphrase);
	const current = getCryptoState().key;
	const dataKey =
		!options.newDataKey && current ? current : await generateDataKey();
	const raw = await rawOf(dataKey);
	const updated = await api<Me>("/keys", {
		method: "PUT",
		body: {
			version: 2,
			passphraseSalt,
			wrappedByPassword: await wrapKey(raw, key, PASSWORD_AAD),
			wrappedByRecovery: await sealForRecovery(raw, recovery),
		} satisfies KeyBundle,
	});
	await keepOnDevice(user.id, raw);
	setEncrypted(true);
	return updated;
}

/** A new recovery key for an encrypted account; the old one stops working. The passphrase stays. */
export async function replaceRecoveryKey(recovery: string): Promise<void> {
	const key = getCryptoState().key;
	if (!key) throw new Error("Locked");
	const bundle = await fetchBundle();
	await api("/keys", {
		method: "PUT",
		body: {
			...bundle,
			wrappedByRecovery: await sealForRecovery(await rawOf(key), recovery),
		} satisfies KeyBundle,
	});
}

/** A new encryption passphrase, for a device that has the key open. */
export async function changePassphrase(passphrase: string): Promise<void> {
	const current = getCryptoState().key;
	if (!current) throw new Error("Locked");
	await rewrap(await rawOf(current), passphrase);
}

async function rewrap(raw: Uint8Array<ArrayBuffer>, passphrase: string) {
	const { passphraseSalt, key } = await newPassphrase(passphrase);
	await api("/keys/rewrap", {
		method: "POST",
		body: {
			version: 2,
			passphraseSalt,
			wrappedByPassword: await wrapKey(raw, key, PASSWORD_AAD),
		},
	});
}

/** Turns encryption off; `reconcileEncryption` then writes the text back as plain text. */
export async function disableEncryption(): Promise<Me> {
	const updated = await api<Me>("/keys/disable", { method: "POST" });
	setEncrypted(false);
	return updated;
}

/** Unlocks this device with the encryption passphrase. */
export async function unlockWithPassphrase(
	user: Me,
	passphrase: string,
): Promise<void> {
	const keys = await fetchBundle();
	let raw: Uint8Array<ArrayBuffer>;
	try {
		raw = await unwrapKey(
			keys.wrappedByPassword,
			await passphraseKek(user.email, keys, passphrase),
			PASSWORD_AAD,
		);
	} catch {
		throw new WrongPassphrase();
	}
	await keepOnDevice(user.id, raw);
}

/**
 * Unlocks with the recovery key (a forgotten passphrase) and seals the data
 * key under a new passphrase, so that works next time.
 */
export async function unlockWithRecovery(
	user: Me,
	recovery: string,
	passphrase: string,
): Promise<void> {
	if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new PassphraseTooShort();
	const bytes = decodeRecovery(recovery);
	if (!bytes) throw new WrongRecoveryKey();
	const keys = await fetchBundle();
	let raw: Uint8Array<ArrayBuffer>;
	try {
		raw = await unwrapKey(
			keys.wrappedByRecovery,
			await recoveryKek(bytes),
			RECOVERY_AAD,
		);
	} catch {
		throw new WrongRecoveryKey();
	}
	await rewrap(raw, passphrase);
	await keepOnDevice(user.id, raw);
}

// ---------------------------------------------------------------------------
// Passcode

export async function setPasscode(userId: string, passcode: string) {
	const key = getCryptoState().key;
	if (!key) throw new Error("Locked");
	await keepOnDevice(userId, await rawOf(key), passcode);
}

export async function removePasscode(userId: string) {
	const key = getCryptoState().key;
	if (!key) throw new Error("Locked");
	await saveDeviceKey(userId, await rawOf(key));
	setKey(key, false);
}

/** Signing out: this device forgets the key. */
export async function forgetKeys(userId: string) {
	await forgetDeviceKey(userId);
	setKey(null, false);
}
