// The maker of the plugin's names: each is `isagi.slack.<short>`.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const slackPlugin = plugin("isagi.slack");

/** This release, as plugin.json has it (a test keeps them the same). */
export const VERSION = "0.9.1";

/** Whether release `other` is later than this one; `""`: none. */
export function laterThanThis(other: string): boolean {
	const parts = (version: string) => version.split(".").map(Number);
	const [theirs, ours] = [parts(other), parts(VERSION)];
	for (let at = 0; at < 3; at++) {
		const difference = (theirs[at] ?? 0) - (ours[at] ?? 0);
		if (difference !== 0) return difference > 0;
	}
	return false;
}
