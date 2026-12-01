import { useEffect, useState } from "react";
import type { Me } from "../../shared/schema";
import { api } from "../api";
import { errorClass, standaloneLinkClass } from "../components/ui";
import { AuthScreen, messageFor, NameStep } from "./LoginPage";

type Pending = { email: string; nameHint: string | null };

/**
 * /welcome, where Google sends someone new: they confirm (or change) the
 * name Google gave us, and only then is their account made.
 */
export function WelcomePage({
	onSignedIn,
}: {
	onSignedIn: (user: Me) => void;
}) {
	const [pending, setPending] = useState<Pending | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		api<Pending>("/auth/signup")
			.then(setPending)
			.catch((err) => setError(messageFor(err)));
	}, []);

	const startOver = () => window.location.assign("/login");

	if (pending)
		return (
			<NameStep
				email={pending.email}
				nameHint={pending.nameHint}
				onDone={(user) => {
					window.history.replaceState(null, "", "/today");
					onSignedIn(user);
				}}
				onStartOver={startOver}
			/>
		);
	if (!error) return null;
	return (
		<AuthScreen title="Let's try that again">
			<div className="mt-8 text-center">
				<p role="alert" className={errorClass}>
					{error}
				</p>
				<a href="/login" className={`mt-6 inline-block ${standaloneLinkClass}`}>
					Back to sign in
				</a>
			</div>
		</AuthScreen>
	);
}
