// Finding and creating accounts, shared by every way of signing in.

import { ulid } from "ulid";
import { ApiError } from "./http";
import { type AppEnv, NO_PASSWORD, type UserRow } from "./types";

type Env = AppEnv["Bindings"];

export function findUserByEmail(env: Env, email: string) {
	return env.DB.prepare("SELECT * FROM users WHERE email = ?")
		.bind(email)
		.first<UserRow>();
}

/**
 * The account for `email`, created (with no password) if there isn't one.
 * Rejects with 403 `signups_closed` when it would be new and sign-ups are
 * closed. Two requests creating the same account at once both get it.
 */
export async function findOrCreateUser(
	env: Env,
	details: { email: string; name: string | null; tz: string },
): Promise<{ user: UserRow; created: boolean }> {
	const existing = await findUserByEmail(env, details.email);
	if (existing) return { user: existing, created: false };
	if (env.SIGNUPS_OPEN !== "true") throw new ApiError(403, "signups_closed");
	const row: UserRow = {
		id: ulid(),
		email: details.email,
		name: details.name,
		password_hash: NO_PASSWORD,
		tz: details.tz,
		settings: "{}",
		created_at: Date.now(),
	};
	const inserted = await env.DB.prepare(
		`INSERT INTO users (id, email, name, password_hash, tz, settings, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING`,
	)
		.bind(
			row.id,
			row.email,
			row.name,
			row.password_hash,
			row.tz,
			row.settings,
			row.created_at,
		)
		.run();
	if (inserted.meta.changes === 1) return { user: row, created: true };
	const user = await findUserByEmail(env, details.email);
	if (!user) throw new ApiError(500, "internal_error");
	return { user, created: false };
}
