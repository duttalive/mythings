// Settings → Security: end-to-end encryption, the recovery key, and this
// device's passcode (SPEC §8.5).

import { type FormEvent, useId, useState } from "react";
import { MIN_PASSPHRASE_LENGTH } from "../../shared/crypto/password";
import { ApiError } from "../api";
import { useAuth } from "../auth/AuthGate";
import { PasswordInput } from "../components/PasswordInput";
import { ActionRow, Field, Segmented } from "../components/SettingsRows";
import {
	secondaryButtonClass as buttonClass,
	dangerButtonClass as dangerClass,
	dangerOutlineClass,
	errorClass,
	inputClass,
	buttonClass as primaryClass,
} from "../components/ui";
import {
	changePassphrase,
	disableEncryption,
	enableEncryption,
	newRecoveryKey,
	PassphraseTooShort,
	removePasscode,
	replaceRecoveryKey,
	setPasscode,
} from "../crypto/account";
import { lockNow, useCryptoState } from "../crypto/session";
import {
	AUTO_LOCK_OPTIONS,
	type AutoLock,
	loadAutoLock,
	saveAutoLock,
} from "./autoLock";
import { useRecentSignIn } from "./ConfirmByEmail";
import { RecoveryKeyCard } from "./RecoveryKeyCard";

const statusClass = "mt-1 text-xs text-[var(--fg-muted)]";

export const MIN_PASSCODE_LENGTH = 6;

function errorText(err: unknown): string {
	if (err instanceof PassphraseTooShort)
		return `Use at least ${MIN_PASSPHRASE_LENGTH} characters for your passphrase.`;
	if (err instanceof ApiError && err.code === "too_many_attempts")
		return "Too many attempts. Wait a minute and try again.";
	return "Something went wrong. Check your connection and try again.";
}

type Panel =
	| "enable"
	| "disable"
	| "recovery"
	| "passphrase"
	| "passcode"
	| null;

export function SecuritySettings() {
	const { user, updateUser } = useAuth();
	const crypto = useCryptoState();
	const [panel, setPanel] = useState<Panel>(null);
	const [status, setStatus] = useState<string | null>(null);
	const { run, prompt } = useRecentSignIn();

	const done = (text: string) => {
		setPanel(null);
		setStatus(text);
	};
	const open = (next: Panel) => {
		setStatus(null);
		setPanel(next);
	};

	return (
		<>
			<ActionRow
				text={
					user.encrypted
						? "End-to-end encryption is on."
						: "End-to-end encryption is off."
				}
				hint={
					user.encrypted
						? "Your tasks, notes, checklists and list names are encrypted on your devices; only you can read them."
						: "Turn it on so your tasks are encrypted on your devices and only you can read them."
				}
				note={
					status && (
						<p role="status" className={statusClass}>
							{status}
						</p>
					)
				}
			>
				{panel === null &&
					!prompt &&
					(user.encrypted ? (
						<span className="flex flex-wrap gap-2">
							<button
								type="button"
								onClick={() => open("passphrase")}
								className={buttonClass}
							>
								Change passphrase…
							</button>
							<button
								type="button"
								onClick={() => open("recovery")}
								className={buttonClass}
							>
								New recovery key…
							</button>
							<button
								type="button"
								onClick={() => open("disable")}
								className={dangerOutlineClass}
							>
								Turn off…
							</button>
						</span>
					) : (
						<button
							type="button"
							onClick={() => open("enable")}
							className={primaryClass}
						>
							Turn on encryption…
						</button>
					))}
			</ActionRow>
			{prompt}
			{!prompt && panel === "enable" && (
				<EnablePanel
					onCancel={() => setPanel(null)}
					onSubmit={(passphrase, recovery) =>
						run(async () => {
							updateUser(await enableEncryption(user, passphrase, recovery));
							done(
								"Encryption is on. Your tasks are being encrypted; your other devices will ask for your encryption passphrase once.",
							);
						})
					}
				/>
			)}
			{!prompt && panel === "passphrase" && (
				<PassphrasePanel
					onCancel={() => setPanel(null)}
					onSubmit={(passphrase) =>
						run(async () => {
							await changePassphrase(passphrase);
							done(
								"Your encryption passphrase is changed. Use the new one to unlock your other devices.",
							);
						})
					}
				/>
			)}
			{!prompt && panel === "recovery" && (
				<RecoveryPanel
					onCancel={() => setPanel(null)}
					onSubmit={(recovery) =>
						run(async () => {
							await replaceRecoveryKey(recovery);
							done(
								"Your new recovery key is ready. The old one no longer works.",
							);
						})
					}
				/>
			)}
			{!prompt && panel === "disable" && (
				<DisablePanel
					onCancel={() => setPanel(null)}
					onSubmit={() =>
						run(async () => {
							updateUser(await disableEncryption());
							if (crypto.passcode) await removePasscode(user.id);
							done("Encryption is off. Your tasks are being decrypted.");
						})
					}
				/>
			)}

			<PasscodeSettings
				encrypted={user.encrypted}
				open={panel === "passcode"}
				onOpen={() => setPanel("passcode")}
				onClose={() => setPanel(null)}
			/>
		</>
	);
}

/** Submits, showing errors; `onSubmit` resolves false while "Confirm it's you" shows. */
function useSubmit(onSubmit: () => Promise<boolean>) {
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await onSubmit();
		} catch (err) {
			setError(errorText(err));
		}
		setBusy(false);
	};
	return { error, busy, submit };
}

/** A new encryption passphrase, typed twice. */
export function NewPassphraseFields({
	value,
	repeat,
	onChange,
	onRepeatChange,
	describedBy,
	label = "Encryption passphrase",
}: {
	value: string;
	repeat: string;
	onChange: (value: string) => void;
	onRepeatChange: (value: string) => void;
	describedBy?: string;
	label?: string;
}) {
	const id = useId();
	const repeatId = useId();
	const hintId = useId();
	const mismatch = repeat !== "" && repeat !== value;
	return (
		<>
			<div className="flex flex-col gap-1 text-sm">
				<label htmlFor={id}>{label}</label>
				<PasswordInput
					id={id}
					autoComplete="new-password"
					value={value}
					onChange={(e) => onChange(e.target.value)}
					aria-describedby={describedBy ? `${hintId} ${describedBy}` : hintId}
					className={inputClass}
				/>
				<p id={hintId} className="text-xs text-[var(--fg-muted)]">
					At least {MIN_PASSPHRASE_LENGTH} characters. You'll type it once on
					each new device. It's separate from how you sign in.
				</p>
			</div>
			<div className="flex flex-col gap-1 text-sm">
				<label htmlFor={repeatId}>Repeat passphrase</label>
				<PasswordInput
					id={repeatId}
					autoComplete="new-password"
					value={repeat}
					onChange={(e) => onRepeatChange(e.target.value)}
					aria-invalid={mismatch || undefined}
					className={inputClass}
				/>
				{mismatch && (
					<p className="text-xs text-overdue">The passphrases don't match.</p>
				)}
			</div>
		</>
	);
}

function Buttons({
	busy,
	disabled,
	action,
	danger,
	onCancel,
}: {
	busy: boolean;
	disabled?: boolean;
	action: string;
	danger?: boolean;
	onCancel: () => void;
}) {
	return (
		<span className="flex gap-2">
			<button
				type="submit"
				disabled={busy || disabled}
				aria-busy={busy}
				className={danger ? dangerClass : primaryClass}
			>
				{busy ? "Saving…" : action}
			</button>
			<button type="button" onClick={onCancel} className={buttonClass}>
				Cancel
			</button>
		</span>
	);
}

function ErrorLine({ id, error }: { id: string; error: string | null }) {
	return (
		error && (
			<p id={id} role="alert" className={errorClass}>
				{error}
			</p>
		)
	);
}

/** Turning encryption on: a passphrase and a recovery key, confirmed as saved. */
function EnablePanel({
	onSubmit,
	onCancel,
}: {
	onSubmit: (passphrase: string, recovery: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const { user } = useAuth();
	const [recovery] = useState(newRecoveryKey);
	const [saved, setSaved] = useState(false);
	const [passphrase, setPassphrase] = useState("");
	const [repeat, setRepeat] = useState("");
	const errorId = useId();
	const { error, busy, submit } = useSubmit(() =>
		onSubmit(passphrase, recovery),
	);
	return (
		<form onSubmit={submit} className="flex flex-col gap-3 py-3">
			<input
				type="email"
				autoComplete="username"
				value={user.email}
				readOnly
				hidden
			/>
			<p className="text-sm text-[var(--fg-muted)]">
				Choose an encryption passphrase and save your recovery key. If you
				forget the passphrase, the recovery key is the only way to read your
				tasks: we can't reset encryption for you.
			</p>
			<NewPassphraseFields
				value={passphrase}
				repeat={repeat}
				onChange={setPassphrase}
				onRepeatChange={setRepeat}
				describedBy={error ? errorId : undefined}
			/>
			<RecoveryKeyCard
				recoveryKey={recovery}
				saved={saved}
				onSavedChange={setSaved}
			/>
			<ErrorLine id={errorId} error={error} />
			<Buttons
				busy={busy}
				disabled={!saved || passphrase === "" || passphrase !== repeat}
				action="Turn on encryption"
				onCancel={onCancel}
			/>
		</form>
	);
}

function PassphrasePanel({
	onSubmit,
	onCancel,
}: {
	onSubmit: (passphrase: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const { user } = useAuth();
	const [passphrase, setPassphrase] = useState("");
	const [repeat, setRepeat] = useState("");
	const errorId = useId();
	const { error, busy, submit } = useSubmit(() => onSubmit(passphrase));
	return (
		<form onSubmit={submit} className="flex flex-col gap-3 py-3">
			<input
				type="email"
				autoComplete="username"
				value={user.email}
				readOnly
				hidden
			/>
			<p className="text-sm text-[var(--fg-muted)]">
				Your devices that are already unlocked stay unlocked. New devices will
				ask for the new passphrase.
			</p>
			<NewPassphraseFields
				label="New encryption passphrase"
				value={passphrase}
				repeat={repeat}
				onChange={setPassphrase}
				onRepeatChange={setRepeat}
				describedBy={error ? errorId : undefined}
			/>
			<ErrorLine id={errorId} error={error} />
			<Buttons
				busy={busy}
				disabled={passphrase === "" || passphrase !== repeat}
				action="Change passphrase"
				onCancel={onCancel}
			/>
		</form>
	);
}

function RecoveryPanel({
	onSubmit,
	onCancel,
}: {
	onSubmit: (recovery: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const [recovery] = useState(newRecoveryKey);
	const [saved, setSaved] = useState(false);
	const errorId = useId();
	const { error, busy, submit } = useSubmit(() => onSubmit(recovery));
	return (
		<form onSubmit={submit} className="flex flex-col gap-3 py-3">
			<p className="text-sm text-[var(--fg-muted)]">
				Your old recovery key will stop working.
			</p>
			<RecoveryKeyCard
				recoveryKey={recovery}
				saved={saved}
				onSavedChange={setSaved}
			/>
			<ErrorLine id={errorId} error={error} />
			<Buttons
				busy={busy}
				disabled={!saved}
				action="Save new recovery key"
				onCancel={onCancel}
			/>
		</form>
	);
}

function DisablePanel({
	onSubmit,
	onCancel,
}: {
	onSubmit: () => Promise<boolean>;
	onCancel: () => void;
}) {
	const errorId = useId();
	const { error, busy, submit } = useSubmit(onSubmit);
	return (
		<form onSubmit={submit} className="flex flex-col gap-3 py-3">
			<p className="text-sm text-[var(--fg-muted)]">
				Your tasks will be stored without end-to-end encryption again. Any
				passcode on this device is removed.
			</p>
			<ErrorLine id={errorId} error={error} />
			<Buttons
				busy={busy}
				danger
				action="Turn off encryption"
				onCancel={onCancel}
			/>
		</form>
	);
}

function PasscodeSettings({
	encrypted,
	open,
	onOpen,
	onClose,
}: {
	encrypted: boolean;
	open: boolean;
	onOpen: () => void;
	onClose: () => void;
}) {
	const { user } = useAuth();
	const crypto = useCryptoState();
	const [first, setFirst] = useState("");
	const [second, setSecond] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	const [autoLock, setAutoLock] = useState<AutoLock>(loadAutoLock);
	const firstId = useId();
	const secondId = useId();
	const errorId = useId();

	if (!encrypted)
		return (
			<ActionRow
				text="Passcode on this device"
				hint="Turn on encryption first, so a passcode can keep this device's copy unreadable while it's locked."
			/>
		);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setError(null);
		if (first.length < MIN_PASSCODE_LENGTH)
			return setError(`Use at least ${MIN_PASSCODE_LENGTH} characters.`);
		if (first !== second) return setError("The passcodes don't match.");
		try {
			await setPasscode(user.id, first);
			setFirst("");
			setSecond("");
			onClose();
			setStatus(
				"Passcode set. mythings locks on this device when you're away.",
			);
		} catch {
			setError("Couldn't set the passcode. Try again.");
		}
	};

	return (
		<>
			<ActionRow
				text={
					crypto.passcode
						? "This device is protected by a passcode."
						: "Add a passcode to lock mythings on this device."
				}
				hint={
					crypto.passcode
						? undefined
						: "While it's locked, nothing on this device can be read without the passcode."
				}
				note={
					status && (
						<p role="status" className={statusClass}>
							{status}
						</p>
					)
				}
			>
				{!open && (
					<span className="flex flex-wrap gap-2">
						{crypto.passcode && (
							<button type="button" onClick={lockNow} className={buttonClass}>
								Lock now
							</button>
						)}
						<button
							type="button"
							onClick={() => {
								setStatus(null);
								onOpen();
							}}
							className={crypto.passcode ? buttonClass : primaryClass}
						>
							{crypto.passcode ? "Change passcode…" : "Set passcode…"}
						</button>
						{crypto.passcode && (
							<button
								type="button"
								onClick={async () => {
									await removePasscode(user.id);
									setStatus("Passcode removed.");
								}}
								className={dangerOutlineClass}
							>
								Remove
							</button>
						)}
					</span>
				)}
			</ActionRow>
			{open && (
				<form onSubmit={submit} className="flex flex-col gap-3 py-3">
					<p className="text-sm text-[var(--fg-muted)]">
						This device only. A longer passcode is harder to guess. If you
						forget it, unlock with your encryption passphrase instead.
					</p>
					<div className="flex flex-col gap-1 text-sm">
						<label htmlFor={firstId}>New passcode</label>
						<PasswordInput
							id={firstId}
							autoComplete="off"
							value={first}
							onChange={(e) => setFirst(e.target.value)}
							className={inputClass}
						/>
					</div>
					<div className="flex flex-col gap-1 text-sm">
						<label htmlFor={secondId}>Repeat passcode</label>
						<PasswordInput
							id={secondId}
							autoComplete="off"
							value={second}
							onChange={(e) => setSecond(e.target.value)}
							aria-describedby={error ? errorId : undefined}
							className={inputClass}
						/>
					</div>
					{error && (
						<p id={errorId} role="alert" className={errorClass}>
							{error}
						</p>
					)}
					<span className="flex gap-2">
						<button type="submit" className={primaryClass}>
							Save passcode
						</button>
						<button type="button" onClick={onClose} className={buttonClass}>
							Cancel
						</button>
					</span>
				</form>
			)}
			{crypto.passcode && (
				<Field group wide label="Lock after">
					{(ids) => (
						<Segmented
							ids={ids}
							value={autoLock}
							options={AUTO_LOCK_OPTIONS.map(([value, label]) => [
								value,
								label,
							])}
							onChange={(value) => {
								setAutoLock(value);
								saveAutoLock(value);
							}}
						/>
					)}
				</Field>
			)}
		</>
	);
}
