// The gate on the worker: every tool call passes here first, code mode's nested ones too, in every conversation of
// a session, subagents' too, whatever things the agent holds or drops. Sessions the plugin did not open pass.
import type { Context, RequestId, SessionId } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	GenerationTask,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { ARGS_MAX, type Doing, SlackGate, ToolApproval } from "./contract-live.ts";
import { gatedKind } from "./gated.ts";
import { slackPlugin } from "./plugin.ts";
import { doingOf } from "./text.ts";

/** What a parked call keeps: the request it raised and the call a person reads in it. */
type Asked = { readonly request: RequestId; readonly arguments: string };

const ASKED = slackPlugin.id("asked");

/** Names a call by what was asked for, so that the same one again is known. Not a secret: a plain 64-bit mix. */
export function digestOf(tool: string, args: string): string {
	let a = 0x811c9dc5;
	let b = 0x1000193;
	const all = `${tool}\n${args}`;
	for (let at = 0; at < all.length; at += 1) {
		a = Math.imul(a ^ all.charCodeAt(at), 0x01000193);
		b = Math.imul(b ^ all.charCodeAt(at), 0x85ebca6b);
	}
	return `${(a >>> 0).toString(16)}.${(b >>> 0).toString(16)}.${all.length}`;
}

/** What the agent is told of a denial: the person's words as theirs, and not to try the same again. */
export const refusal = (reason: string) =>
	[
		"A person did not approve this call. Do not try it again unchanged, or another way.",
		reason === "" ? "" : `Their words: ${JSON.stringify(reason)}`,
	]
		.join(" ")
		.trim();

/** The tools an agent asks its person with. */
const ASKS = /^pi__things__workspace__(ask|ask_elevation|request)$/;

export function gate(session: SessionId) {
	const server = <T>(context: Context, fn: (gate: Service, ctx: never) => Promise<T>) =>
		chord(
			async (ctx) => fn((await ctx.get(SlackGate, { session })) as unknown as Service, ctx as never),
			context,
		) as Promise<T>;
	const report = <T>(context: Context, fn: (service: Service, ctx: never) => Promise<T>) =>
		server(context, fn).catch((error) => console.warn(`slack: the server was not told: ${String(error)}`));
	return defineExtension({
		name: slackPlugin.id("gate"),
		hooks: [
			hook(ToolTask, {
				beforeTool: async (call, api, context) => {
					if (ASKS.test(call.name)) await report(context, (it, ctx) => it.question({}, ctx));
					const now: Doing = { call: call.id, ...doingOf(call.name, call.arguments as Record<string, unknown>) };
					await report(context, (it, ctx) => it.doing({ doing: now }, ctx));
					// Every call is decided by the server. One that can't be asked blocks the call: the hook's throw does.
					const digest = digestOf(call.name, JSON.stringify(call.arguments, null, 2));
					const verdict = await server(context, (it, ctx) => it.check({ tool: call.name, digest }, ctx));
					if (verdict.block !== "") return { block: verdict.block };
					if (gatedKind(call.name) === undefined) return undefined;
					const args = JSON.stringify(call.arguments, null, 2);
					const asked = await api.memo<Asked>(ASKED, context);
					if (asked !== undefined) {
						if (asked.arguments !== args) return { block: "The call changed after a person was asked about it." };
						const settled = await api.readSignal(RequestSettled, asked.request, context);
						if (settled === undefined) {
							// Again: stopped between asking and telling, the card would be nowhere. Told once all the same.
							await report(context, (it, ctx) => it.asked({ request: asked.request, tool: call.name }, ctx));
							return { sleep: { signals: [RequestSettled.key(asked.request)] } };
						}
						const value = settled.kind === "value" ? settled.value : undefined;
						const result = value?.result as { allow?: boolean; reason?: string } | undefined;
						const yes = value?.status === "resolved" && result?.allow === true;
						const status = yes ? "approved" : value?.status === "resolved" ? "denied" : "closed";
						await report(context, (it, ctx) => it.settled({ request: asked.request, status }, ctx));
						if (yes) return undefined;
						if (status === "denied")
							await report(context, (it, ctx) => it.denied({ digest: digestOf(call.name, args) }, ctx));
						return { block: refusal(result?.reason?.trim() ?? "") };
					}
					if (verdict.denied)
						return { block: "A person denied this same call just now. Do something else, or ask them." };
					if (!verdict.ask) return undefined;
					if (args.length > ARGS_MAX)
						return { block: `This call is too long to show a person whole (${args.length} characters).` };
					const receipt = await raiseAsAgents(
						ToolApproval,
						{
							input: { agent: verdict.agent, tool: call.name, arguments: args },
							why: "This tool is set to ask first.",
						},
						withRequestInvocation(
							{ conversationId: api.conversationId, callId: call.id, taskId: api.taskId },
							context,
						),
					);
					await api.memo<Asked>(ASKED, { request: receipt.request, arguments: args }, context);
					if (receipt.status !== "open" && receipt.status !== "resolved")
						return { block: "Nobody can be asked about this call now." };
					await report(context, (it, ctx) => it.asked({ request: receipt.request, tool: call.name }, ctx));
					return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
				},
				afterTool: async (_call, _result, _api, context) => {
					await report(context, (it, ctx) => it.doing({ doing: null }, ctx));
					return undefined;
				},
			}),
			hook(GenerationTask, {
				onRunEnd: async (end, api, context) => {
					if (String(api.conversationId) !== "1") return;
					const kind =
						end.kind === "answered" ? "answered" : String(end.reason) === "aborted" ? "stopped" : "failed";
					await report(context, (it, ctx) => it.ended({ kind }, ctx));
				},
			}),
		],
	});
}

type Service = {
	check(
		args: { tool: string; digest: string },
		ctx: never,
	): Promise<{ readonly ask: boolean; readonly agent: string; readonly denied: boolean; readonly block: string }>;
	doing(args: { doing: Doing | null }, ctx: never): Promise<null>;
	denied(args: { digest: string }, ctx: never): Promise<null>;
	asked(args: { request: RequestId; tool: string }, ctx: never): Promise<null>;
	settled(args: { request: RequestId; status: "approved" | "denied" | "closed" }, ctx: never): Promise<null>;
	question(args: object, ctx: never): Promise<null>;
	ended(args: { kind: "answered" | "failed" | "stopped" }, ctx: never): Promise<null>;
};
