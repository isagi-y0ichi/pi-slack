// What each crash case does, and the step it is killed at.
export type Case = {
	readonly step: string;
	readonly count?: number;
	/** The scripted model's answers, in turn; a tool call, or words. */
	readonly script: readonly (string | { readonly tool: string; readonly args: Record<string, string> })[];
	readonly coding?: boolean;
	readonly approve?: boolean;
	readonly env?: boolean;
};

const DELEGATE = { tool: "delegate", args: { member: "reviewer", task: "Test task." } };
const BASH = { tool: "bash", args: { command: "echo test-data" } };

export const CASES: Readonly<Record<string, Case>> = {
	posted: { step: "posted", script: ["Test answer."] },
	opened: { step: "opened", script: ["Test answer."] },
	said: { step: "said", script: ["Test answer."] },
	// The second thread opened is the delegated one.
	delegated: { step: "opened", count: 2, script: [DELEGATE, "Test answer."] },
	published: { step: "appended", script: ["Test answer."] },
	asking: { step: "asking", script: [BASH, "Test answer."], coding: true },
	upload: { step: "uploading", script: ["Test answer."] },
	uploaded: { step: "uploaded", script: ["Test answer."] },
	token: { step: "none", script: ["Test answer."], env: true },
};
