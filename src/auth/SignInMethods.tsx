// Settings → Account → sign-in methods: the emailed code (always on) and
// Google, which can be connected and disconnected here (SPEC §8).

import { useEffect, useState } from "react";
import { api } from "../api";
import { ActionRow } from "../components/SettingsRows";
import { dangerOutlineClass, secondaryButtonClass } from "../components/ui";
import { useRecentSignIn } from "../security/ConfirmByEmail";
import { useAuth } from "./AuthGate";

type Identity = { provider: string; email: string; createdAt: number };

const OUTCOMES: Record<string, { text: string; error?: boolean }> = {
	connected: { text: "Google is connected. You can now sign in with it." },
	google_taken: {
		text: "That Google account is already connected to another mythings account.",
		error: true,
	},
	google_cancelled: { text: "Connecting Google was cancelled.", error: true },
	google_failed: {
		text: "Connecting Google didn't work. Please try again.",
		error: true,
	},
};

/** What the server said after Google sent the person back (`?google=…`), once. */
function useReturnedOutcome() {
	const [outcome] = useState(() => {
		const url = new URL(window.location.href);
		const value = url.searchParams.get("google");
		if (value) {
			url.searchParams.delete("google");
			window.history.replaceState(
				null,
				"",
				`${url.pathname}${url.search}${url.hash}`,
			);
		}
		return value ? (OUTCOMES[value] ?? OUTCOMES.google_failed) : null;
	});
	return outcome ?? null;
}

export function SignInMethods() {
	const { user } = useAuth();
	const [google, setGoogle] = useState<"off" | "loading" | Identity | null>(
		"loading",
	);
	const [status, setStatus] = useState(useReturnedOutcome());
	const [busy, setBusy] = useState(false);
	const { run, prompt } = useRecentSignIn();

	useEffect(() => {
		Promise.all([
			api<{ providers?: string[] }>("/auth/config"),
			api<Identity[]>("/auth/identities"),
		])
			.then(([config, identities]) => {
				if (!config.providers?.includes("google")) return setGoogle("off");
				setGoogle(identities.find((i) => i.provider === "google") ?? null);
			})
			.catch(() => setGoogle("off"));
	}, []);

	const connect = async () => {
		setBusy(true);
		setStatus(null);
		try {
			await run(async () => {
				const { url } = await api<{ url: string }>("/auth/oauth/google/link", {
					method: "POST",
				});
				window.location.assign(url);
			});
		} catch {
			setStatus(OUTCOMES.google_failed ?? null);
		}
		setBusy(false);
	};

	const disconnect = async () => {
		setBusy(true);
		setStatus(null);
		try {
			await api("/auth/identities/google", { method: "DELETE" });
			setGoogle(null);
			setStatus({
				text: "Google is disconnected. Sign in with an emailed code instead.",
			});
		} catch {
			setStatus({
				text: "Couldn't disconnect Google. Check your connection.",
				error: true,
			});
		}
		setBusy(false);
	};

	const note = status && (
		<p
			role={status.error ? "alert" : "status"}
			className={`mt-1 text-xs ${status.error ? "text-overdue" : "text-[var(--fg-muted)]"}`}
		>
			{status.text}
		</p>
	);

	return (
		<>
			<ActionRow
				text="Sign in with email"
				hint={`A code or link we send to ${user.email}. Always on.`}
			/>
			{google !== "off" && google !== "loading" && (
				<ActionRow
					text="Sign in with Google"
					hint={
						google
							? `Connected to ${google.email}.`
							: "Connect a Google account to sign in with it."
					}
					note={note}
				>
					{!prompt &&
						(google ? (
							<button
								type="button"
								disabled={busy}
								onClick={() => void disconnect()}
								className={dangerOutlineClass}
							>
								Disconnect
							</button>
						) : (
							<button
								type="button"
								disabled={busy}
								aria-busy={busy}
								onClick={() => void connect()}
								className={secondaryButtonClass}
							>
								Connect Google…
							</button>
						))}
				</ActionRow>
			)}
			{prompt}
		</>
	);
}
