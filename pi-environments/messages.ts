import { envPlugin } from "./plugin.ts";

export const messages = envPlugin.messages({
	en: {
		title: "Environment",
		tickRead: "See",
		tickEdit: "Change",
		approve: "Approve a call",
	},
});
