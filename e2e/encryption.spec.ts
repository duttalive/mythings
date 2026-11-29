import { expect, test } from "@playwright/test";
import {
	expectReady,
	expectSynced,
	PASSPHRASE,
	quickEntry,
	row,
	signInWithCode,
	signUp,
	turnOnEncryption,
} from "./helpers";

type Pulled = { rows: { entity: string; row: { title: string } }[] };

async function serverTitles(page: import("@playwright/test").Page) {
	const res = await page.request.get("/api/sync/pull?since=0&limit=500");
	return ((await res.json()) as Pulled).rows.map((r) => r.row.title);
}

test("end-to-end encryption hides text from the server and unlocks on another device", async ({
	page,
	browser,
}) => {
	const email = await signUp(page);
	await quickEntry(page, "Written before encryption");
	await expectSynced(page);

	const recovery = await turnOnEncryption(page);
	expect(recovery).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){7}$/);

	await quickEntry(page, "Written after encryption");
	await expect
		.poll(async () => (await serverTitles(page)).join(" "), {
			timeout: 15_000,
		})
		.not.toContain("Written");
	expect((await serverTitles(page)).every((t) => t.startsWith("e1:"))).toBe(
		true,
	);

	// Another device: signing in by email, then the passphrase opens the key.
	const other = await browser.newPage();
	await signInWithCode(other, email);
	await expect(
		other.getByRole("heading", { name: "Unlock your data" }),
	).toBeVisible();
	await other.getByLabel("Encryption passphrase").fill("not the passphrase");
	await other.getByRole("button", { name: "Unlock" }).click();
	await expect(other.getByRole("alert")).toContainText(
		"doesn't unlock your data",
	);
	await other.getByLabel("Encryption passphrase").fill(PASSPHRASE);
	await other.getByRole("button", { name: "Unlock" }).click();
	await expectReady(other);
	await other.goto("/today");
	await expect(row(other, "Written before encryption")).toBeVisible();
	await other.goto("/inbox");
	await expect(row(other, "Written after encryption")).toBeVisible();

	// A passcode locks this device; the right one opens it again.
	await page.goto("/settings");
	await page.getByRole("button", { name: "Set passcode…" }).click();
	await page.getByLabel("New passcode").fill("135791");
	await page.getByLabel("Repeat passcode").fill("135791");
	await page.getByRole("button", { name: "Save passcode" }).click();
	await page.getByRole("button", { name: "Lock now" }).click();
	await expect(
		page.getByRole("heading", { name: "mythings is locked" }),
	).toBeVisible();
	await page.getByLabel("Passcode").fill("000000");
	await page.getByRole("button", { name: "Unlock" }).click();
	await expect(page.getByRole("alert")).toContainText("Wrong passcode");
	await page.getByLabel("Passcode").fill("135791");
	await page.getByRole("button", { name: "Unlock" }).click();
	await expectReady(page);
	await other.close();

	// A third device without the passphrase: the recovery key opens it and a
	// new passphrase is chosen, which then works anywhere.
	const third = await browser.newPage();
	await signInWithCode(third, email);
	await third.getByRole("button", { name: "Use my recovery key" }).click();
	await third.getByLabel("Recovery key").fill(recovery);
	await third.getByLabel("New encryption passphrase").fill("a new passphrase");
	await third.getByLabel("Repeat passphrase").fill("a new passphrase");
	await third.getByRole("button", { name: "Unlock" }).click();
	await expectReady(third);
	await third.goto("/inbox");
	await expect(row(third, "Written after encryption")).toBeVisible();
	await third.close();

	const fourth = await browser.newPage();
	await signInWithCode(fourth, email);
	await fourth.getByLabel("Encryption passphrase").fill("a new passphrase");
	await fourth.getByRole("button", { name: "Unlock" }).click();
	await expectReady(fourth);
	await fourth.close();
});
