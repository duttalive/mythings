import { describe, expect, it } from "vitest";
import { randomToken, sha256Hex } from "../../worker/crypto";

describe("tokens", () => {
	it("generates unique url-safe tokens", () => {
		const a = randomToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(randomToken()).not.toBe(a);
	});

	it("hashes to hex", async () => {
		expect(await sha256Hex("abc")).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
	});
});
