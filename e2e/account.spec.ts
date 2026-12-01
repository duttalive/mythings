import { expect, type Page, test } from "@playwright/test";
import {
	emailCode,
	emailLink,
	expectReady,
	giveName,
	open,
	signIn,
	signInWithCode,
	signUp,
	uniqueEmail,
} from "./helpers";

test("signing in by email: the code, resending, and a different email", async ({
	page,
}) => {
	const email = await signUp(page);
	await page.context().clearCookies();
	await page.goto("/today");
	await expect(
		page.getByRole("heading", { name: "Welcome to mythings" }),
	).toBeVisible();
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Continue with email" }).click();
	await expect(page.getByText(email)).toBeVisible();
	await expect(
		page.getByRole("button", { name: /send a new code in \d+s/ }),
	).toBeDisabled();
	await page.getByLabel("Code").fill("12345x6");
	await expect(page.getByLabel("Code")).toHaveValue("123456");
	const code = await emailCode(page, email);
	if (code !== "123456") {
		await page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.getByRole("alert")).toContainText("doesn't match");
	}
	await page.getByLabel("Code").fill(code);
	await page.getByRole("button", { name: "Continue" }).click();
	await expectReady(page);
	await expect(page).toHaveURL(/\/today$/);
});

test("the emailed link signs in only when its button is pressed, once", async ({
	page,
	browser,
}) => {
	const email = await signUp(page);
	await page.context().clearCookies();
	await page.goto("/today");
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Continue with email" }).click();
	const link = await emailLink(page, email);

	// Opened in another browser (as from a phone's mail app), it still works.
	const other = await browser.newPage();
	await other.goto(link);
	await expect(other.getByText(`Continue as ${email}`)).toBeVisible();
	await other.reload();
	await other.getByRole("button", { name: "Continue", exact: true }).click();
	await expectReady(other);
	await expect(other).toHaveURL(/\/today$/);

	await page.goto(link);
	await expect(page.getByRole("alert")).toContainText("expired");
	await page.goto("/email-sign-in");
	await expect(page.getByRole("alert")).toContainText("incomplete");
	await other.close();
});

test("the changelog is public and the app shows its version", async ({
	page,
}) => {
	await page.goto("/changelog");
	await expect(
		page.getByRole("heading", { name: "What's new in mythings" }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: /^Version \d+\.\d+\.\d+/ }).first(),
	).toBeVisible();

	await signUp(page);
	await open(page, "/settings");
	await expect(
		page.getByRole("region", { name: "About" }).getByText(/^\d+\.\d+\.\d+$/),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "What's new" })).toHaveAttribute(
		"href",
		"/changelog",
	);
});

test("one screen for everyone: someone new gives a name before the account exists", async ({
	page,
}) => {
	const email = uniqueEmail();
	for (const path of ["/signup", "/login"]) {
		await page.goto(path);
		await expect(
			page.getByRole("heading", { name: "Welcome to mythings" }),
		).toBeVisible();
		await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
		await expect(page.getByLabel("Name")).toHaveCount(0);
		await expect(
			page.getByRole("link", { name: "Terms of Service" }),
		).toBeVisible();
	}
	await signInWithCode(page, email);
	await expect(
		page.getByRole("heading", { name: "What should we call you?" }),
	).toBeVisible();
	await expect(page.getByText(email)).toBeVisible();
	const create = page.getByRole("button", { name: "Create my account" });
	await expect(create).toBeDisabled();
	await page.getByLabel("Your name").fill("   ");
	await expect(create).toBeDisabled();

	// Start over: nothing was made, and the same email comes back to the name step.
	await page.getByRole("button", { name: "Start over" }).click();
	await expect(
		page.getByRole("heading", { name: "Welcome to mythings" }),
	).toBeVisible();
	await signInWithCode(page, email);
	await giveName(page, "Ada Lovelace");
	await expectReady(page);
	await expect(page).toHaveURL(/\/today$/);
	await open(page, "/settings");
	await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
		"Ada Lovelace",
	);
	await expect(page.getByText("Sign in with email")).toBeVisible();
});

test("the name can be changed in Settings", async ({ page }) => {
	await signUp(page);
	await open(page, "/settings");
	const name = page.getByLabel("Name", { exact: true });
	await expect(name).toHaveValue("E2E Tester");
	await name.fill("Grace Hopper");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.getByText("Saved.")).toBeVisible();
	await page.reload();
	await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
		"Grace Hopper",
	);
});

test("the legal pages are public and linked from Settings", async ({
	page,
}) => {
	await page.goto("/privacy");
	await expect(
		page.getByRole("heading", { level: 1, name: "Privacy Policy" }),
	).toBeVisible();
	await page.getByRole("link", { name: "Terms of Service" }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: "Terms of Service" }),
	).toBeVisible();

	await signUp(page);
	await open(page, "/settings");
	await expect(
		page.getByRole("link", { name: "Privacy Policy" }),
	).toHaveAttribute("href", "/privacy");
	await expect(
		page.getByRole("link", { name: "Terms of Service" }),
	).toHaveAttribute("href", "/terms");
});

test("signing out asks first", async ({ page }) => {
	await signUp(page);
	const sidebar = page.getByRole("complementary", { name: "Sidebar" });
	await sidebar.getByRole("button", { name: "Sign out" }).click();
	const dialog = page.getByRole("alertdialog", {
		name: "Sign out of mythings?",
	});
	await expect(dialog).toBeVisible();
	// The safe choice has focus; Escape or Cancel keeps you signed in.
	await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("navigation", { name: "Lists" })).toBeVisible();

	await sidebar.getByRole("button", { name: "Sign out" }).click();
	await dialog.getByRole("button", { name: "Sign out" }).click();
	await expect(
		page.getByRole("heading", { name: "Welcome to mythings" }),
	).toBeVisible();
});

/** On the stand-in Google page (worker/dev-oidc.ts): picks an account and continues. */
async function pickGoogleAccount(page: Page, email: string, name?: string) {
	await expect(
		page.getByRole("heading", { name: "Fake Google (local testing)" }),
	).toBeVisible();
	await page.getByLabel("Email").fill(email);
	if (name) await page.getByLabel("Name").fill(name);
	await page.getByRole("button", { name: "Continue" }).click();
}

test("Continue with Google: someone new confirms their name, then signs straight in next time", async ({
	page,
}) => {
	const email = `e2e-${Date.now()}-${process.pid}@gmail.com`;
	await page.goto("/login");
	await page.getByRole("link", { name: "Continue with Google" }).click();
	await pickGoogleAccount(page, email, "Grace Hopper");
	await expect(page).toHaveURL(/\/welcome$/);
	await expect(page.getByLabel("Your name")).toHaveValue("Grace Hopper");
	await page.getByLabel("Your name").fill("Grace");
	await page.getByRole("button", { name: "Create my account" }).click();
	await expectReady(page);
	await expect(page).toHaveURL(/\/today$/);
	await open(page, "/settings");
	await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Grace");
	await expect(page.getByText(`Connected to ${email}.`)).toBeVisible();

	await page.context().clearCookies();
	await page.goto("/login");
	await page.getByRole("link", { name: "Continue with Google" }).click();
	await pickGoogleAccount(page, email);
	await expectReady(page);
});

test("Google won't take over an email account; it's connected from Settings instead", async ({
	page,
}) => {
	const email = await signUp(page);
	await page.context().clearCookies();
	await page.goto("/login");
	await page.getByRole("link", { name: "Continue with Google" }).click();
	await pickGoogleAccount(page, email);
	await expect(page.getByRole("alert")).toContainText(
		"This email already has a mythings account",
	);

	await signIn(page, email);
	await open(page, "/settings");
	await page.getByRole("button", { name: "Connect Google…" }).click();
	await pickGoogleAccount(page, email);
	await expect(page.getByText("Google is connected.")).toBeVisible();
	await expect(page.getByText(`Connected to ${email}.`)).toBeVisible();

	await page.getByRole("button", { name: "Disconnect" }).click();
	await expect(page.getByText("Google is disconnected.")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Connect Google…" }),
	).toBeVisible();
});

test("the home page introduces the app and leads to sign-up and sign-in", async ({
	page,
}) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { level: 1, name: /calm place/ }),
	).toBeVisible();
	// The preview's to-dos can be ticked off.
	const preview = page.getByRole("checkbox", { name: "Complete Call Mum" });
	await preview.check();
	await expect(preview).toBeChecked();

	await page
		.getByRole("link", { name: /Get started/ })
		.first()
		.click();
	await expect(page).toHaveURL(/\/signup$/);
	await expect(
		page.getByRole("heading", { name: "Welcome to mythings" }),
	).toBeVisible();

	await page.getByRole("link", { name: "mythings home" }).click();
	await expect(page).toHaveURL(/\/$/);
	await page
		.getByRole("navigation", { name: "Site" })
		.getByRole("link", { name: "Sign in" })
		.click();
	await expect(
		page.getByRole("heading", { name: "Welcome to mythings" }),
	).toBeVisible();
	await page.goBack();
	await expect(
		page.getByRole("link", { name: /Get started/ }).first(),
	).toBeVisible();
});

test("on a phone, the Settings section bar jumps to each section", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await signUp(page);
	await open(page, "/settings");
	const bar = page.getByRole("navigation", { name: "Settings sections" });
	const main = page.locator("main");
	for (const name of ["Data", "About", "Lists"]) {
		await bar.getByRole("link", { name, exact: true }).click();
		await expect(bar.getByRole("link", { name, exact: true })).toHaveAttribute(
			"aria-current",
			"true",
		);
		await expect(
			page.getByRole("region", { name, exact: true }).getByRole("heading"),
		).toBeInViewport();
	}
	expect(await main.evaluate((m) => m.scrollTop)).toBeGreaterThan(0);
});
