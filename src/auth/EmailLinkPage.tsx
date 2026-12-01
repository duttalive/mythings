import { useEffect, useState } from "react";
import type { Me } from "../../shared/schema";
import { api } from "../api";
import {
	errorClass,
	largeButtonClass,
	standaloneLinkClass,
} from "../components/ui";
import { verifyEmailSignIn } from "./emailSignIn";
import {
	AgreementLine,
	AuthScreen,
	messageFor,
	useFinishSignIn,
} from "./LoginPage";

/**
 * /email-sign-in?token=…, from a sign-in email (SPEC §8). Opening the page
 * only shows whose link it is; the button signs in. So a mail scanner or a
 * browser that loads links ahead of time can't use the link up.
 */
export function EmailLinkPage({
	onSignedIn,
}: {
	onSignedIn: (user: Me) => void;
}) {
	const token = new URLSearchParams(window.location.search).get("token") ?? "";
	const [email, setEmail] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(
		token ? null : "This link is incomplete. Open it again from the email.",
	);
	const [busy, setBusy] = useState(false);
	const { finish, nameStep } = useFinishSignIn(
		(user) => {
			// Into the app, without the token in the address bar or history.
			window.history.replaceState(null, "", "/today");
			onSignedIn(user);
		},
		() => window.location.assign("/login"),
	);

	useEffect(() => {
		if (!token) return;
		api<{ email: string }>("/auth/email/link", {
			method: "POST",
			body: { token },
		})
			.then((link) => setEmail(link.email))
			.catch((err) => setError(messageFor(err)));
	}, [token]);

	async function signIn() {
		setBusy(true);
		setError(null);
		try {
			const result = await verifyEmailSignIn({ token });
			window.history.replaceState(null, "", "/today");
			finish(result);
		} catch (err) {
			setError(messageFor(err));
			setEmail(null);
			setBusy(false);
		}
	}

	if (nameStep) return nameStep;
	return (
		<AuthScreen
			title="Welcome to mythings"
			intro={
				email && (
					<>
						Continue as <strong className="text-[var(--fg)]">{email}</strong>.
					</>
				)
			}
		>
			{email ? (
				<div className="mt-8 flex flex-col gap-4">
					<button
						type="button"
						onClick={() => void signIn()}
						disabled={busy}
						aria-busy={busy}
						className={largeButtonClass}
					>
						{busy ? "Signing you in…" : "Continue"}
					</button>
					<AgreementLine />
				</div>
			) : (
				error && (
					<div className="mt-8 text-center">
						<p role="alert" className={errorClass}>
							{error}
						</p>
						<a
							href="/login"
							className={`mt-6 inline-block ${standaloneLinkClass}`}
						>
							Back to sign in
						</a>
					</div>
				)
			)}
		</AuthScreen>
	);
}
