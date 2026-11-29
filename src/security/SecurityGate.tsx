// Shows the app only once this device can read the account's text (SPEC
// §8.5): asks for the encryption passphrase (or the recovery key) on a device that hasn't
// got the encryption key yet, and for the passcode on a locked device. Also
// locks a device with a passcode after a while away.

import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useId,
	useState,
} from "react";
import { MIN_PASSPHRASE_LENGTH } from "../../shared/crypto/password";
import { ApiError } from "../api";
import { useAuth } from "../auth/AuthGate";
import { PasswordInput } from "../components/PasswordInput";
import {
	errorClass,
	focusRing,
	largeButtonClass,
	largeInputClass,
	standaloneLinkClass,
} from "../components/ui";
import {
	enableEncryption,
	forgetKeys,
	isRecoveryKey,
	newRecoveryKey,
	PassphraseTooShort,
	takeTypedKeys,
	unlockWithKeys,
	unlockWithPassphrase,
	unlockWithRecovery,
	WrongPassphrase,
	WrongRecoveryKey,
} from "../crypto/account";
import { openWithPasscode, usableKey } from "../crypto/deviceKeys";
import {
	getCryptoState,
	lockNow,
	setEncrypted,
	setKey,
	startCrypto,
	useCryptoState,
} from "../crypto/session";
import { autoLockMs } from "./autoLock";
import { useRecentSignIn } from "./ConfirmByEmail";
import { RecoveryKeyCard } from "./RecoveryKeyCard";
import { NewPassphraseFields } from "./SecuritySettings";

const inputClass = largeInputClass;
const primaryClass = largeButtonClass;

export function SecurityGate({ children }: { children: ReactNode }) {
	const { user } = useAuth();
	const crypto = useCryptoState();
	const [checked, setChecked] = useState(false);

	// Load this device's key; right after signing in with a password, that
	// password opens an account whose passphrase is still its password.
	useEffect(() => {
		let cancelled = false;
		setChecked(false);
		void (async () => {
			await startCrypto(user.id, user.encrypted);
			const typed = takeTypedKeys(user.email);
			const state = getCryptoState();
			if (user.encrypted && typed && !state.key && !state.passcode)
				await unlockWithKeys(user.id, typed.encKey).catch(() => false);
			if (!cancelled) setChecked(true);
		})();
		return () => {
			cancelled = true;
		};
	}, [user.id, user.email, user.encrypted]);

	useEffect(() => setEncrypted(user.encrypted), [user.encrypted]);

	useAutoLock(crypto.passcode && crypto.key !== null);

	if (!crypto.ready || !checked) return null;
	if (crypto.passcode && !crypto.key) return <LockScreen />;
	if (user.encrypted && !crypto.key) return <UnlockScreen />;
	return children;
}

/** Locks after the chosen time without input, or that long in the background. */
function useAutoLock(active: boolean) {
	useEffect(() => {
		if (!active) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let hiddenAt: number | null = null;
		const arm = () => {
			clearTimeout(timer);
			const ms = autoLockMs();
			if (ms > 0) timer = setTimeout(lockNow, ms);
		};
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				hiddenAt = Date.now();
				if (autoLockMs() === 0) lockNow();
			} else {
				if (hiddenAt !== null && Date.now() - hiddenAt >= autoLockMs())
					lockNow();
				hiddenAt = null;
				arm();
			}
		};
		const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
		for (const event of events)
			window.addEventListener(event, arm, { passive: true });
		document.addEventListener("visibilitychange", onVisibility);
		arm();
		return () => {
			clearTimeout(timer);
			for (const event of events) window.removeEventListener(event, arm);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [active]);
}

function Screen({ title, children }: { title: string; children: ReactNode }) {
	return (
		<main className="flex min-h-full items-center justify-center px-4 py-12">
			<div className="w-full max-w-sm">
				<img src="/favicon.svg" alt="" className="mx-auto size-12" />
				<h1 className="mt-5 text-center text-2xl font-bold">{title}</h1>
				{children}
			</div>
		</main>
	);
}

function SignOutLink() {
	const { signOut } = useAuth();
	return (
		<p className="mt-6 text-center text-sm">
			<button
				type="button"
				onClick={() => void signOut()}
				className={standaloneLinkClass}
			>
				Sign out
			</button>
		</p>
	);
}

/** The passcode, on a locked device. */
function LockScreen() {
	const { user } = useAuth();
	const [passcode, setPasscode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const id = useId();
	const errorId = useId();

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		const result = await openWithPasscode(user.id, passcode);
		if (result.ok) {
			setKey(await usableKey(result.raw), true);
			return;
		}
		setBusy(false);
		setPasscode("");
		if (result.attemptsLeft <= 0) {
			// Too many tries: this device forgot the key. The passphrase opens it again.
			await forgetKeys(user.id);
			return;
		}
		setError(
			`Wrong passcode. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left before you'll need your encryption passphrase.`,
		);
	}

	return (
		<Screen title="mythings is locked">
			<p className="mt-2 text-center text-sm text-[var(--fg-muted)]">
				Enter this device's passcode.
			</p>
			<form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
				<div className="flex flex-col gap-1.5">
					<label htmlFor={id} className="text-sm font-medium">
						Passcode
					</label>
					<PasswordInput
						id={id}
						autoComplete="off"
						autoFocus
						value={passcode}
						onChange={(e) => setPasscode(e.target.value)}
						aria-describedby={error ? errorId : undefined}
						className={inputClass}
					/>
				</div>
				{error && (
					<p id={errorId} role="alert" className={errorClass}>
						{error}
					</p>
				)}
				<button
					type="submit"
					disabled={busy || passcode === ""}
					aria-busy={busy}
					className={primaryClass}
				>
					{busy ? "Unlocking…" : "Unlock"}
				</button>
			</form>
			<p className="mt-6 text-center text-sm text-[var(--fg-muted)]">
				Forgot it?{" "}
				<button
					type="button"
					onClick={() => void forgetKeys(user.id)}
					className={standaloneLinkClass}
				>
					Use your encryption passphrase instead
				</button>
			</p>
		</Screen>
	);
}

type UnlockMode = "passphrase" | "recovery" | "startOver";

/** The encryption passphrase (or recovery key), on a device without the key. */
function UnlockScreen() {
	const { user } = useAuth();
	const [mode, setMode] = useState<UnlockMode>("passphrase");
	const [passphrase, setPassphrase] = useState("");
	const [repeat, setRepeat] = useState("");
	const [recovery, setRecovery] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [newKey, setNewKey] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	const passphraseId = useId();
	const recoveryId = useId();
	const errorId = useId();
	const { run, prompt } = useRecentSignIn();

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			if (mode === "passphrase") await unlockWithPassphrase(user, passphrase);
			else if (mode === "recovery")
				await run(() => unlockWithRecovery(user, recovery, passphrase));
			else if (newKey && saved)
				await run(async () => {
					await enableEncryption(user, passphrase, newKey, {
						newDataKey: true,
					});
				});
		} catch (err) {
			setError(
				err instanceof WrongPassphrase
					? "That passphrase doesn't unlock your data. If you've forgotten it, use your recovery key."
					: err instanceof WrongRecoveryKey
						? "That recovery key doesn't match. Check it and try again."
						: err instanceof PassphraseTooShort
							? `Use at least ${MIN_PASSPHRASE_LENGTH} characters for your new passphrase.`
							: err instanceof ApiError && err.code === "too_many_attempts"
								? "Too many attempts. Wait a minute and try again."
								: "Couldn't unlock. Check your connection and try again.",
			);
		}
		setBusy(false);
	}

	const switchTo = (next: UnlockMode) => {
		setMode(next);
		setError(null);
		setPassphrase("");
		setRepeat("");
		if (next === "startOver") setNewKey(newRecoveryKey());
	};

	const choosing = mode !== "passphrase";

	return (
		<Screen
			title={
				mode === "startOver" ? "Start over with encryption" : "Unlock your data"
			}
		>
			<p className="mt-2 text-center text-sm text-[var(--fg-muted)]">
				{mode === "passphrase"
					? "Your tasks are end-to-end encrypted. Enter your encryption passphrase to read them on this device. If you turned on encryption before passphrases existed, it's your password."
					: mode === "recovery"
						? "Enter the recovery key you saved when you turned on encryption, and choose a new encryption passphrase."
						: "Without your passphrase or recovery key, your encrypted tasks can't be read by anyone, including us. You can keep using mythings with a new key; anything that can't be read will show a lock."}
			</p>
			{prompt ? (
				<div className="mt-6">{prompt}</div>
			) : (
				<form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
					<input
						type="email"
						autoComplete="username"
						value={user.email}
						readOnly
						hidden
					/>
					{mode === "recovery" && (
						<div className="flex flex-col gap-1.5">
							<label htmlFor={recoveryId} className="text-sm font-medium">
								Recovery key
							</label>
							<input
								id={recoveryId}
								autoComplete="off"
								spellCheck={false}
								value={recovery}
								onChange={(e) => setRecovery(e.target.value)}
								placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
								className={`${inputClass} font-mono`}
							/>
						</div>
					)}
					{mode === "startOver" && newKey && (
						<RecoveryKeyCard
							recoveryKey={newKey}
							saved={saved}
							onSavedChange={setSaved}
						/>
					)}
					{choosing ? (
						<NewPassphraseFields
							label="New encryption passphrase"
							value={passphrase}
							repeat={repeat}
							onChange={setPassphrase}
							onRepeatChange={setRepeat}
							describedBy={error ? errorId : undefined}
						/>
					) : (
						<div className="flex flex-col gap-1.5">
							<label htmlFor={passphraseId} className="text-sm font-medium">
								Encryption passphrase
							</label>
							<PasswordInput
								id={passphraseId}
								autoComplete="current-password"
								value={passphrase}
								onChange={(e) => setPassphrase(e.target.value)}
								aria-describedby={error ? errorId : undefined}
								className={inputClass}
							/>
						</div>
					)}
					{error && (
						<p id={errorId} role="alert" className={errorClass}>
							{error}
						</p>
					)}
					<button
						type="submit"
						disabled={
							busy ||
							passphrase === "" ||
							(choosing && passphrase !== repeat) ||
							(mode === "recovery" && !isRecoveryKey(recovery)) ||
							(mode === "startOver" && !saved)
						}
						aria-busy={busy}
						className={primaryClass}
					>
						{mode === "startOver"
							? busy
								? "Starting over…"
								: "Start over"
							: busy
								? "Unlocking…"
								: "Unlock"}
					</button>
				</form>
			)}
			<div className="mt-6 flex flex-col items-center gap-2 text-sm">
				{mode !== "passphrase" && (
					<button
						type="button"
						onClick={() => switchTo("passphrase")}
						className={standaloneLinkClass}
					>
						Use my passphrase
					</button>
				)}
				{mode !== "recovery" && (
					<button
						type="button"
						onClick={() => switchTo("recovery")}
						className={standaloneLinkClass}
					>
						Use my recovery key
					</button>
				)}
				{mode === "recovery" && (
					<button
						type="button"
						onClick={() => switchTo("startOver")}
						className={`rounded text-[var(--fg-muted)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--fg)] pointer-coarse:py-2 ${focusRing}`}
					>
						I don't have it
					</button>
				)}
			</div>
			<SignOutLink />
		</Screen>
	);
}
