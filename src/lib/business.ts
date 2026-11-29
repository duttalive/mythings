// Who runs the hosted instance at mythings.dynocoder.com, shown on the
// Privacy Policy, the Terms of Service and the home page footer. A fork that
// runs its own instance should replace these with its own details.

export const BUSINESS = {
	name: "SEVENFOLD VENTURES",
	constitution: "Proprietorship",
	gstin: "29GUNPD1729L1Z3",
	address: [
		"33, Desk VO-F01, 1st Floor",
		"1st Main, CBI Main Road",
		"Ganga Nagar, HMT Layout",
		"Bengaluru, Karnataka 560032",
		"India",
	],
} as const;

/** One line for footers: name, constitution and GSTIN. */
export const BUSINESS_LINE = `${BUSINESS.name} · ${BUSINESS.constitution} · GSTIN ${BUSINESS.gstin}`;
