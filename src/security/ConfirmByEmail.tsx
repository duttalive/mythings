// "Confirm it's you": changing encryption keys or connecting Google needs a recent sign-in. If it
// has been a while, we email a code to the account's address; entering it
// signs in again on this device, and the change goes ahead.

import {
	type FormEvent,
	type ReactNode,
	useCallback,
	useId,
	useState,
} from "react";
import { ApiError } from "../api";
import { useAuth } from "../auth/AuthGate";
import {
	cleanCode,
	startEmailSignIn,
	verifyEmailSignIn,
} from "../auth/emailSignIn";
import { messageFor } from "../auth/LoginPage";
import {
	secondaryButtonClass as buttonClass,
	errorClass,
	inputClass,
	buttonClass as primaryClass,
} from "../components/ui";

/**
 * Runs an action that may need a recent sign-in. If the server asks for one
 * (`reauth_required`), `run` resolves to false and `prompt` shows the email
 * step; once confirmed, the action runs again.
 */
export function useRecentSignIn(): {
	run: (action: () => Promise<void>) => Promise<boolean>;
	prompt: ReactNode;
} {
	const [pending, setPending] = useState<(() => Promise<void>) | null>(null);
	const run = useCallback(async (action: () => Promise<void>) => {
		try {
			await action();
			return true;
		} catch (err) {
			if (err instanceof ApiError && err.code === "reauth_required") {
				setPending(() => action);
				return false;
			}
			throw err;
		}
	}, []);
	const prompt = pending && (
		<ConfirmByEmail
			onConfirmed={async () => {
				await pending();
				setPending(null);
			}}
			onCancel={() => setPending(null)}
		/>
	);
	return { run, prompt };
}

export function ConfirmByEmail({
	onConfirmed,
	onCancel,
}: {
	/** Runs once the code is accepted; its errors show here. */
	onConfirmed: () => Promise<void>;
	onCancel: () => void;
}) {
	const { user, updateUser } = useAuth();
	const [challengeId, setChallengeId] = useState<string | null>(null);
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const codeId = useId();
	const errorId = useId();

	const send = async () => {
		setBusy(true);
		setError(null);
		try {
			setChallengeId(await startEmailSignIn(user.email));
			setCode("");
		} catch (err) {
			setError(messageFor(err));
		}
		setBusy(false);
	};

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (!challengeId) return;
		setBusy(true);
		setError(null);
		try {
			const result = await verifyEmailSignIn({ challengeId, code });
			if ("user" in result) updateUser(result.user);
		} catch (err) {
			setError(messageFor(err));
			setBusy(false);
			return;
		}
		try {
			await onConfirmed();
		} catch {
			setError("Something went wrong. Check your connection and try again.");
			setBusy(false);
		}
	};

	return (
		<form
			onSubmit={submit}
			className="flex flex-col gap-3 py-3"
			aria-label="Confirm it's you"
		>
			<p className="text-sm font-medium">Confirm it's you</p>
			<p className="text-sm text-[var(--fg-muted)]">
				{challengeId ? (
					<>
						We sent a 6-digit code to{" "}
						<strong className="text-[var(--fg)]">{user.email}</strong>. Enter it
						to continue.
					</>
				) : (
					<>
						For your security, we'll email a code to{" "}
						<strong className="text-[var(--fg)]">{user.email}</strong> before
						making this change.
					</>
				)}
			</p>
			{challengeId && (
				<div className="flex flex-col gap-1 text-sm">
					<label htmlFor={codeId}>Code</label>
					<input
						id={codeId}
						inputMode="numeric"
						autoComplete="one-time-code"
						// biome-ignore lint/a11y/noAutofocus: the only thing to do next
						autoFocus
						value={code}
						onChange={(e) => setCode(cleanCode(e.target.value))}
						aria-describedby={error ? errorId : undefined}
						className={`${inputClass} font-mono tracking-[0.3em]`}
					/>
				</div>
			)}
			{error && (
				<p id={errorId} role="alert" className={errorClass}>
					{error}
				</p>
			)}
			<span className="flex flex-wrap gap-2">
				{challengeId ? (
					<>
						<button
							type="submit"
							disabled={busy || code.length !== 6}
							aria-busy={busy}
							className={primaryClass}
						>
							{busy ? "Confirming…" : "Confirm"}
						</button>
						<button
							type="button"
							disabled={busy}
							onClick={() => void send()}
							className={buttonClass}
						>
							Send a new code
						</button>
					</>
				) : (
					<button
						type="button"
						disabled={busy}
						aria-busy={busy}
						onClick={() => void send()}
						className={primaryClass}
					>
						{busy ? "Sending…" : "Email me a code"}
					</button>
				)}
				<button type="button" onClick={onCancel} className={buttonClass}>
					Cancel
				</button>
			</span>
		</form>
	);
}
