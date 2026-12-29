// The app's piece of the address: which of its pages shows. Channels are workspaces of their own, so none is named.
export type SlackRoute =
	| { readonly page: "" | "notes" | "inbox" | "tools" | "agents" | "environments" | "help" }
	| { readonly page: "dm"; readonly member: string }
	/** One message of the channel the address names. */
	| { readonly page: "message"; readonly message: string };

const PAGES = ["notes", "inbox", "tools", "agents", "environments", "help"] as const;

export const pieceOf = (route: SlackRoute): string[] =>
	route.page === "dm"
		? ["dm", route.member]
		: route.page === "message"
			? ["message", route.message]
			: route.page === ""
				? []
				: [route.page];

export const slackRoute = {
	parse(segments: readonly string[]) {
		const [first, second] = segments;
		if (first === undefined) return { value: { page: "" } as SlackRoute, inner: [] };
		if (first === "dm" && second !== undefined)
			return { value: { page: "dm", member: second } as SlackRoute, inner: segments.slice(2) };
		if (first === "message" && second !== undefined && /^[0-9a-f-]{1,64}$/.test(second))
			return { value: { page: "message", message: second } as SlackRoute, inner: segments.slice(2) };
		const page = PAGES.find((each) => each === first);
		return page === undefined ? undefined : { value: { page } as SlackRoute, inner: segments.slice(1) };
	},
	format: pieceOf,
};
