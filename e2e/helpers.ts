import { expect, type Page } from "@playwright/test";

/** An encryption passphrase for tests that turn encryption on. */
export const PASSPHRASE = "e2e-passphrase-123";

let counter = 0;
export function uniqueEmail(): string {
	return `e2e-${Date.now()}-${process.pid}-${counter++}@mythings.test`;
}

/** The newest sign-in email to an address (the local dev mailbox). */
async function latestMail(page: Page, email: string): Promise<string> {
	let text: string | undefined;
	await expect
		.poll(async () => {
			const res = await page.request.get(
				`/api/dev/mail?to=${encodeURIComponent(email)}`,
			);
			text = ((await res.json()) as { text: string }[])[0]?.text;
			return text;
		})
		.toBeTruthy();
	return text as string;
}

/** The code in the newest sign-in email to an address. */
export async function emailCode(page: Page, email: string): Promise<string> {
	const code = (await latestMail(page, email)).match(
		/enter this code: (\d{6})/,
	)?.[1];
	expect(code).toBeTruthy();
	return code as string;
}

/** The link in the newest sign-in email to an address, as a path. */
export async function emailLink(page: Page, email: string): Promise<string> {
	const link = (await latestMail(page, email)).match(
		/\/email-sign-in\?token=[\w-]+/,
	)?.[0];
	expect(link).toBeTruthy();
	return link as string;
}

/** Signs in (or up) from the login page with an emailed code. */
export async function signInWithCode(page: Page, email: string): Promise<void> {
	await page.goto("/today");
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Continue with email" }).click();
	await expect(
		page.getByRole("heading", { name: "Check your email" }),
	).toBeVisible();
	await page.getByLabel("Code").fill(await emailCode(page, email));
	await page.getByRole("button", { name: "Continue" }).click();
}

/** Creates an account from the sign-up page and waits for the app. */
export async function signUp(
	page: Page,
	email = uniqueEmail(),
): Promise<string> {
	await page.goto("/today");
	await page.getByRole("button", { name: "Create an account" }).click();
	await page.getByLabel("Name").fill("E2E Tester");
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(
		page.getByRole("heading", { name: "Check your email" }),
	).toBeVisible();
	await page.getByLabel("Code").fill(await emailCode(page, email));
	await page.getByRole("button", { name: "Continue" }).click();
	await expectReady(page);
	return email;
}

export async function signIn(page: Page, email: string): Promise<void> {
	await signInWithCode(page, email);
	await expectReady(page);
}

/** Settings → Security: turns encryption on; resolves to the recovery key. */
export async function turnOnEncryption(page: Page): Promise<string> {
	await page.goto("/settings");
	await page.getByRole("button", { name: "Turn on encryption…" }).click();
	await page.getByLabel("Encryption passphrase").fill(PASSPHRASE);
	await page.getByLabel("Repeat passphrase").fill(PASSPHRASE);
	const recovery = (await page.getByTestId("recovery-key").textContent()) ?? "";
	await page.getByLabel("I've saved my recovery key somewhere safe.").check();
	await page.getByRole("button", { name: "Turn on encryption" }).click();
	await expect(page.getByText("End-to-end encryption is on.")).toBeVisible();
	return recovery;
}

/** The shell is up and the first sync finished. */
export async function expectReady(page: Page): Promise<void> {
	await expect(page.getByRole("navigation", { name: "Lists" })).toBeVisible();
	await expect(page.getByTestId("sync-status")).toHaveText("Synced");
}

/** Waits until every local change has reached the server. */
export async function expectSynced(page: Page): Promise<void> {
	await expect(page.getByTestId("sync-status")).toHaveText("Synced", {
		timeout: 10_000,
	});
}

/** Titles of the to-do rows in the main list, in order. */
export function rowTitles(page: Page) {
	return page
		.locator("main [data-row-id]")
		.evaluateAll((rows) =>
			rows.map(
				(row) =>
					row.querySelector("[data-row-title]")?.textContent?.trim() ?? "",
			),
		);
}

/** A to-do's checkbox, by the to-do's title. */
export function checkbox(page: Page, title: string) {
	return page
		.locator("main")
		.getByRole("checkbox", { name: `Complete ${title}`, exact: true });
}

/** A to-do row by its exact title. */
export function row(page: Page, title: string) {
	const exact = new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
	return page
		.locator("main [data-row-id]")
		.filter({ has: page.locator("[data-row-title]", { hasText: exact }) });
}

/** Opens the app's Quick Entry (⌥Space) and saves a to-do. */
export async function quickEntry(page: Page, text: string): Promise<void> {
	await page.keyboard.press("Alt+Space");
	const dialog = page.getByRole("dialog", { name: "Quick Entry" });
	await dialog.getByLabel("Title", { exact: true }).fill(text);
	await dialog.getByLabel("Title", { exact: true }).press("Enter");
	await expect(dialog).toBeHidden();
}

/** Loads a page and waits until the app is up and synced. */
export async function open(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expectReady(page);
}

export async function goTo(page: Page, list: string): Promise<void> {
	await page
		.getByRole("navigation", { name: "Lists" })
		.getByRole("link", { name: list, exact: false })
		.first()
		.click();
	await expect(page.getByRole("heading", { level: 1 })).toContainText(list);
}
