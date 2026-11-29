import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useId,
	useState,
} from "react";
import type { Me } from "../../shared/schema";
import { ApiError, api } from "../api";
import { PasswordInput } from "../components/PasswordInput";
import {
	errorClass,
	focusRing,
	largeButtonClass,
	largeInputClass,
	standaloneLinkClass,
} from "../components/ui";
import { signIn } from "../crypto/account";
import {
	cleanCode,
	type SignedIn,
	startEmailSignIn,
	verifyEmailSignIn,
} from "./emailSignIn";

/** The first step, the code, or (for accounts that still have one) a password. */
type Step = "email" | "code" | "password";

const MESSAGES: Record<string, string> = {
	invalid_credentials: "Incorrect email or password.",
	too_many_attempts: "Too many attempts. Wait a minute and try again.",
	too_many_emails:
		"We've sent several emails to this address today. Check your spam folder, or try again tomorrow.",
	login_locked:
		"Too many unsuccessful sign-ins. Try again later, or sign in with an emailed code instead.",
	signups_closed: "Sign-ups are closed on this server.",
	wrong_code: "That code isn't right. Check the email and try again.",
	code_expired:
		"This code has expired or was tried too many times. Send a new one.",
	link_expired:
		"This link has expired or was already used. Sign in again to get a new one.",
	email_failed: "We couldn't send the email just now. Please try again.",
};

const FIELD_MESSAGES: Record<string, string> = {
	email: "Enter a valid email address.",
	password: "Password must be at least 8 characters.",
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
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [challengeId, setChallengeId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const { finish, nameStep } = useFinishSignIn(onSignedIn);
	const nameId = useId();
	const emailId = useId();
	const passwordId = useId();
	const errorId = useId();

	useEffect(() => {
		api<{ signupsOpen: boolean }>("/auth/config")
			.then((c) => setSignupsOpen(c.signupsOpen))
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
			if (step === "password") {
				onSignedIn(await signIn(email, password));
				return;
			}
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

	const title =
		step === "password"
			? "Sign in with your password"
			: signup
				? "Create your account"
				: "Sign in to mythings";
	const intro =
		step === "password"
			? "For accounts made before email sign-in. Passwords are going away soon; you can always sign in with an emailed code."
			: signup
				? "Free. Your tasks sync across all your devices and work offline."
				: "We'll email you a link and a code to sign in. No password needed.";

	return (
		<AuthScreen title={title} intro={intro} onHome={onHome}>
			<form onSubmit={submit} className="mt-8 flex flex-col gap-4" noValidate>
				{signup && step === "email" && (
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
						autoComplete={step === "password" ? "username" : "email"}
						required
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						aria-describedby={error ? errorId : undefined}
						className={inputClass}
					/>
				</div>
				{step === "password" && (
					<div className="flex flex-col gap-1.5">
						<label htmlFor={passwordId} className="text-sm font-medium">
							Password
						</label>
						<PasswordInput
							id={passwordId}
							autoComplete="current-password"
							required
							value={password}
							onChange={(e) => setPassword(e.target.value)}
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
					disabled={busy}
					aria-busy={busy}
					className={`mt-2 ${largeButtonClass}`}
				>
					{step === "password"
						? busy
							? "Signing in…"
							: "Sign in"
						: busy
							? "Sending…"
							: signup
								? "Create account"
								: "Continue with email"}
				</button>
				{step === "email" && (signup || signupsOpen) && <AgreementLine />}
			</form>

			<div className="mt-6 flex flex-col items-center gap-2 text-center text-sm text-[var(--fg-muted)]">
				{step === "password" ? (
					<button
						type="button"
						onClick={() => go("email", false)}
						className={standaloneLinkClass}
					>
						Sign in with an emailed code instead
					</button>
				) : signup ? (
					<p>
						Already have an account?{" "}
						<button
							type="button"
							onClick={() => go("email", false)}
							className={standaloneLinkClass}
						>
							Sign in
						</button>
					</p>
				) : (
					<>
						{signupsOpen && (
							<p>
								New here?{" "}
								<button
									type="button"
									onClick={() => go("email", true)}
									className={standaloneLinkClass}
								>
									Create an account
								</button>
							</p>
						)}
						<button
							type="button"
							onClick={() => go("password", false)}
							className={standaloneLinkClass}
						>
							Sign in with a password
						</button>
					</>
				)}
			</div>
		</AuthScreen>
	);
}
