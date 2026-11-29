import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useId,
	useState,
} from "react";
import type { Me } from "../../shared/schema";
import { ApiError, api } from "../api";
import {
	errorClass,
	focusRing,
	largeButtonClass,
	largeInputClass,
	largeSecondaryButtonClass,
	standaloneLinkClass,
} from "../components/ui";
import {
	cleanCode,
	type SignedIn,
	startEmailSignIn,
	verifyEmailSignIn,
} from "./emailSignIn";

/** The email form, then the code. */
type Step = "email" | "code";

const MESSAGES: Record<string, string> = {
	too_many_attempts: "Too many attempts. Wait a minute and try again.",
	too_many_emails:
		"We've sent several emails to this address today. Check your spam folder, or try again tomorrow.",
	signups_closed: "Sign-ups are closed on this server.",
	wrong_code: "That code isn't right. Check the email and try again.",
	code_expired:
		"This code has expired or was tried too many times. Send a new one.",
	link_expired:
		"This link has expired or was already used. Sign in again to get a new one.",
	email_failed: "We couldn't send the email just now. Please try again.",
	google_failed:
		"Signing in with Google didn't work. Please try again, or use your email.",
	google_cancelled: "Google sign-in was cancelled.",
	google_email_in_use:
		"There's already a mythings account with this email. Sign in with an emailed code, then connect Google in Settings → Account.",
};

const FIELD_MESSAGES: Record<string, string> = {
	email: "Enter a valid email address.",
	name: "Enter your name (up to 100 characters).",
	code: "Enter the 6-digit code from the email.",
};

export function messageFor(err: unknown): string {
	if (err instanceof ApiError) {
		const field = err.body.issues?.[0]?.path.at(-1);
		const message =
			(typeof field === "string" && FIELD_MESSAGES[field]) ||
			MESSAGES[err.code];
		if (message) return message;
	}
	return "Something went wrong. Please try again.";
}

const inputClass = largeInputClass;

/** Seconds before "send it again" works. */
const RESEND_COOLDOWN_S = 60;

/** "By continuing you agree to…", under the buttons that can create an account. */
export function AgreementLine() {
	const link = `underline underline-offset-2 transition-colors duration-150 hover:text-[var(--fg)] rounded ${focusRing}`;
	return (
		<p className="text-center text-xs text-[var(--fg-muted)]">
			By continuing you agree to the{" "}
			<a href="/terms" className={link}>
				Terms of Service
			</a>{" "}
			and{" "}
			<a href="/privacy" className={link}>
				Privacy Policy
			</a>
			.
		</p>
	);
}

export function AuthScreen({
	title,
	intro,
	onHome,
	children,
}: {
	title: string;
	intro?: ReactNode;
	/** Back to the public home page (from the logo). */
	onHome?: () => void;
	children: ReactNode;
}) {
	return (
		<main className="flex min-h-full items-center justify-center px-4 py-12">
			<div className="w-full max-w-sm">
				<a
					href="/"
					onClick={(e) => {
						if (!onHome) return;
						e.preventDefault();
						onHome();
					}}
					className="mx-auto block w-fit rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
				>
					<img src="/favicon.svg" alt="mythings home" className="size-12" />
				</a>
				<h1 className="mt-5 text-center text-2xl font-bold">{title}</h1>
				{intro && (
					<p className="mt-2 text-center text-sm text-[var(--fg-muted)]">
						{intro}
					</p>
				)}
				{children}
			</div>
		</main>
	);
}

/**
 * After an email sign-in: a new account without a name is asked for one
 * before going in. Everyone else goes straight in.
 */
export function useFinishSignIn(onSignedIn: (user: Me) => void) {
	const [newUser, setNewUser] = useState<Me | null>(null);
	const finish = ({ user, created }: SignedIn) => {
		if (created && !user.name) setNewUser(user);
		else onSignedIn(user);
	};
	const nameStep = newUser && <NameStep user={newUser} onDone={onSignedIn} />;
	return { finish, nameStep };
}

function NameStep({ user, onDone }: { user: Me; onDone: (user: Me) => void }) {
	const [name, setName] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const id = useId();
	const errorId = useId();

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			onDone(await api<Me>("/me", { method: "PATCH", body: { name } }));
		} catch (err) {
			setError(messageFor(err));
			setBusy(false);
		}
	}

	return (
		<AuthScreen
			title="Welcome to mythings"
			intro={
				<>
					Your account for{" "}
					<strong className="text-[var(--fg)]">{user.email}</strong> is ready.
				</>
			}
		>
			<form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
				<div className="flex flex-col gap-1.5">
					<label htmlFor={id} className="text-sm font-medium">
						What should we call you?
					</label>
					<input
						id={id}
						autoComplete="name"
						// biome-ignore lint/a11y/noAutofocus: the only field on the page
						autoFocus
						required
						maxLength={100}
						value={name}
						onChange={(e) => setName(e.target.value)}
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
					disabled={busy || name.trim() === ""}
					aria-busy={busy}
					className={largeButtonClass}
				>
					{busy ? "Saving…" : "Continue"}
				</button>
			</form>
		</AuthScreen>
	);
}

/** After the email went out: the code field, and resending. */
function CodeStep({
	email,
	challengeId,
	onResend,
	onBack,
	onSignedIn,
}: {
	email: string;
	challengeId: string;
	onResend: () => Promise<void>;
	onBack: () => void;
	onSignedIn: (result: SignedIn) => void;
}) {
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_S);
	const codeId = useId();
	const errorId = useId();

	useEffect(() => {
		if (cooldown <= 0) return;
		const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
		return () => clearTimeout(timer);
	}, [cooldown]);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			onSignedIn(await verifyEmailSignIn({ challengeId, code }));
		} catch (err) {
			setError(messageFor(err));
			setBusy(false);
		}
	}

	async function resend() {
		setError(null);
		setNotice(null);
		setCooldown(RESEND_COOLDOWN_S);
		try {
			await onResend();
			setCode("");
			setNotice("A new email is on its way. Only the newest code works.");
		} catch (err) {
			setError(messageFor(err));
		}
	}

	return (
		<AuthScreen
			title="Check your email"
			intro={
				<>
					We sent a sign-in link and a 6-digit code to{" "}
					<strong className="text-[var(--fg)]">{email}</strong>. Open the link,
					or enter the code here.
				</>
			}
		>
			<form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
				<div className="flex flex-col gap-1.5">
					<label htmlFor={codeId} className="text-sm font-medium">
						Code
					</label>
					<input
						id={codeId}
						inputMode="numeric"
						autoComplete="one-time-code"
						// biome-ignore lint/a11y/noAutofocus: the only field on the page
						autoFocus
						value={code}
						onChange={(e) => setCode(cleanCode(e.target.value))}
						aria-describedby={error ? errorId : undefined}
						className={`${inputClass} text-center font-mono text-xl tracking-[0.4em]`}
					/>
				</div>
				{error && (
					<p id={errorId} role="alert" className={errorClass}>
						{error}
					</p>
				)}
				{notice && (
					<p role="status" className="text-sm text-[var(--fg-muted)]">
						{notice}
					</p>
				)}
				<button
					type="submit"
					disabled={busy || code.length !== 6}
					aria-busy={busy}
					className={largeButtonClass}
				>
					{busy ? "Signing in…" : "Continue"}
				</button>
			</form>
			<p className="mt-6 text-center text-sm text-[var(--fg-muted)]">
				No email? Check spam, or{" "}
				<button
					type="button"
					onClick={resend}
					disabled={cooldown > 0}
					className={`${standaloneLinkClass} disabled:cursor-default disabled:text-[var(--fg-muted)] disabled:no-underline`}
				>
					{cooldown > 0 ? `resend in ${cooldown}s` : "send it again"}
				</button>
				.
			</p>
			<p className="mt-2 text-center text-sm">
				<button type="button" onClick={onBack} className={standaloneLinkClass}>
					Use a different email
				</button>
			</p>
		</AuthScreen>
	);
}

/** Google's "G", in its own colours (Google's sign-in branding guidelines). */
function GoogleLogo() {
	return (
		<svg viewBox="0 0 48 48" aria-hidden="true" className="size-5 shrink-0">
			<path
				fill="#FFC107"
				d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
			/>
			<path
				fill="#FF3D00"
				d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
			/>
			<path
				fill="#4CAF50"
				d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
			/>
			<path
				fill="#1976D2"
				d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
			/>
		</svg>
	);
}

/** "Continue with Google": a plain link; the server takes it from there (worker/oauth.ts). */
function GoogleButton() {
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return (
		<a
			href={`/api/auth/oauth/google/start?tz=${encodeURIComponent(tz)}`}
			className={`${largeSecondaryButtonClass} gap-2`}
		>
			<GoogleLogo />
			Continue with Google
		</a>
	);
}

/** An error the server sent people back with (`/login?error=…`), once. */
function useReturnedError(): string | null {
	const [code] = useState(() => {
		const params = new URLSearchParams(window.location.search);
		const error = params.get("error");
		if (error) {
			params.delete("error");
			const rest = params.toString();
			window.history.replaceState(
				null,
				"",
				`${window.location.pathname}${rest ? `?${rest}` : ""}`,
			);
		}
		return error;
	});
	return code ? (MESSAGES[code] ?? MESSAGES.google_failed ?? null) : null;
}

export function LoginPage({
	initialMode = "login",
	onSignedIn,
	onHome,
}: {
	initialMode?: "login" | "signup";
	onSignedIn: (user: Me) => void;
	/** Back to the public home page (from the logo). */
	onHome?: () => void;
}) {
	const [signup, setSignup] = useState(initialMode === "signup");
	const [step, setStep] = useState<Step>("email");
	const [signupsOpen, setSignupsOpen] = useState(false);
	const [google, setGoogle] = useState(false);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [challengeId, setChallengeId] = useState<string | null>(null);
	const returned = useReturnedError();
	const [error, setError] = useState<string | null>(returned);
	const [busy, setBusy] = useState(false);
	const { finish, nameStep } = useFinishSignIn(onSignedIn);
	const nameId = useId();
	const emailId = useId();
	const errorId = useId();

	useEffect(() => {
		api<{ signupsOpen: boolean; providers?: string[] }>("/auth/config")
			.then((c) => {
				setSignupsOpen(c.signupsOpen);
				setGoogle(c.providers?.includes("google") === true);
			})
			.catch(() => {});
	}, []);

	const sendEmail = async () => {
		setChallengeId(await startEmailSignIn(email, signup ? name : undefined));
	};

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await sendEmail();
			setStep("code");
		} catch (err) {
			setError(messageFor(err));
		}
		setBusy(false);
	}

	const go = (next: Step, asSignup = signup) => {
		setStep(next);
		setSignup(asSignup);
		setError(null);
	};

	if (nameStep) return nameStep;
	if (step === "code" && challengeId)
		return (
			<CodeStep
				email={email}
				challengeId={challengeId}
				onResend={sendEmail}
				onBack={() => go("email")}
				onSignedIn={finish}
			/>
		);

	return (
		<AuthScreen
			title={signup ? "Create your account" : "Sign in to mythings"}
			intro={
				signup
					? "Free. Your tasks sync across all your devices and work offline."
					: "No password needed: continue with Google, or we'll email you a link and a code."
			}
			onHome={onHome}
		>
			{google && (
				<div className="mt-8 flex flex-col gap-4">
					<GoogleButton />
					<div
						className="flex items-center gap-3 text-xs text-[var(--fg-muted)]"
						aria-hidden="true"
					>
						<span className="h-px flex-1 bg-[var(--border)]" />
						or
						<span className="h-px flex-1 bg-[var(--border)]" />
					</div>
				</div>
			)}
			<form
				onSubmit={submit}
				className={`${google ? "mt-4" : "mt-8"} flex flex-col gap-4`}
				noValidate
			>
				{signup && (
					<div className="flex flex-col gap-1.5">
						<label htmlFor={nameId} className="text-sm font-medium">
							Name
						</label>
						<input
							id={nameId}
							autoComplete="name"
							maxLength={100}
							value={name}
							onChange={(e) => setName(e.target.value)}
							aria-describedby={error ? errorId : undefined}
							className={inputClass}
						/>
					</div>
				)}
				<div className="flex flex-col gap-1.5">
					<label htmlFor={emailId} className="text-sm font-medium">
						Email
					</label>
					<input
						id={emailId}
						type="email"
						autoComplete="email"
						required
						value={email}
						onChange={(e) => setEmail(e.target.value)}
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
					disabled={busy}
					aria-busy={busy}
					className={`mt-2 ${largeButtonClass}`}
				>
					{busy
						? "Sending…"
						: signup
							? "Create account"
							: "Continue with email"}
				</button>
				{(signup || signupsOpen) && <AgreementLine />}
			</form>

			{(signup || signupsOpen) && (
				<p className="mt-6 text-center text-sm text-[var(--fg-muted)]">
					{signup ? "Already have an account?" : "New here?"}{" "}
					<button
						type="button"
						onClick={() => go("email", !signup)}
						className={standaloneLinkClass}
					>
						{signup ? "Sign in" : "Create an account"}
					</button>
				</p>
			)}
		</AuthScreen>
	);
}
