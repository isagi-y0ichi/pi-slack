// The agent's half: a tool for each connector, `environment` required, and the gate that asks a person first. Nothing
// here sees a token or makes a request: it tells the server which connector with which input.
import { contribute, defineFacet, type Schema, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	GenerationTask,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Calls, type Card, EnvCall } from "./contract.ts";
import { type Connector, Connectors } from "./link.ts";
import { envPlugin } from "./plugin.ts";

type Context = Parameters<typeof chord>[1];
type RequestId = Parameters<typeof RequestSettled.key>[0];
/** What a parked call keeps. */
type Asked = { readonly request: RequestId; readonly arguments: string };
const ASKED = envPlugin.id("asked");

export const toolName = (connector: string) => `env_${connector.replace(/[^A-Za-z0-9]+/g, "_")}`;

/** The connector's arguments and the environment the agent named, apart. */
function split(args: unknown) {
	const { environment, ...input } = (args ?? {}) as Record<string, unknown>;
	return { environment: String(environment ?? ""), input: JSON.stringify(input) };
}

function parameters(connector: Connector): Schema<unknown> {
	const input = connector.input as { properties?: object; required?: string[] };
	return {
		type: "object",
		properties: {
			environment: { type: "string", description: "The environment picked for this conversation, by name." },
			...input.properties,
		},
		required: ["environment", ...(input.required ?? [])],
		additionalProperties: false,
	} as never;
}

/** `connectors` is read when used: a connector's plugin may load after this one. */
function extension(session: SessionId, connectors: () => readonly Connector[]) {
	const tools = () => new Map(connectors().map((each) => [toolName(each.name), each]));
	const server = <T>(context: Context, fn: (calls: Service, ctx: never) => Promise<T>) =>
		chord(
			async (ctx) => fn((await ctx.get(Calls, { session })) as unknown as Service, ctx as never),
			context,
		) as Promise<T>;
	const report = (context: Context, fn: (calls: Service, ctx: never) => Promise<unknown>) =>
		server(context, fn).catch((error) => console.warn(`environments: the server was not told: ${String(error)}`));
	const built = () =>
		[...tools()].map(([name, connector]) =>
			defineTool({
				name,
				description: `${connector.description} Needs the environment picked for this conversation.`,
				parameters: parameters(connector) as never,
				direct: true,
				execute: async (args, api, context) => {
					const call = `${api.conversationId}:${api.callId}`;
					const answer = await server(context as Context, (it, ctx) =>
						it.run({ call, tool: connector.name, ...split(args) }, ctx),
					);
					return { output: [{ type: "text" as const, text: answer.text }] };
				},
			}),
		);
	const made = defineExtension({
		name: envPlugin.id("connectors"),
		hooks: [
			hook(ToolTask, {
				beforeTool: async (found, api, context) => {
					const connector = tools().get(found.name);
					if (connector === undefined) return undefined;
					const call = `${api.conversationId}:${found.id}`;
					const args = JSON.stringify(found.arguments);
					const asked = await api.memo<Asked>(ASKED, context);
					if (asked !== undefined) {
						if (asked.arguments !== args) return { block: "The call changed after a person was asked about it." };
						const settled = await api.readSignal(RequestSettled, asked.request, context);
						if (settled === undefined) {
							// Again: stopped between asking and telling, the card would be nowhere. Told once all the same.
							await report(context, (it, ctx) =>
								it.asked({ call, request: asked.request, tool: found.name }, ctx),
							);
							return { sleep: { signals: [RequestSettled.key(asked.request)] } };
						}
						const value = settled.kind === "value" ? settled.value : undefined;
						const result = value?.result as { allow?: boolean; reason?: string } | undefined;
						const yes = value?.status === "resolved" && result?.allow === true;
						const status = yes ? "approved" : value?.status === "resolved" ? "denied" : "closed";
						await report(context, (it, ctx) => it.settled({ call, status }, ctx));
						if (yes) return undefined;
						const reason = result?.reason?.trim() ?? "";
						const theirs = reason === "" ? "" : ` Their words: ${JSON.stringify(reason)}`;
						return {
							block: `A person did not approve this call. Do not try it again unchanged, or another way.${theirs}`,
						};
					}
					// A server that can't say blocks the call: the hook's throw does.
					const verdict = await server(context, (it, ctx) =>
						it.check({ call, tool: connector.name, ...split(found.arguments) }, ctx),
					);
					if (verdict.decision === "refused") return { block: verdict.reason };
					if (verdict.decision !== "ask") return undefined;
					const receipt = await raiseAsAgents(
						EnvCall,
						{ input: verdict.card[0]!, why: "This needs a person's approval in this environment." },
						withRequestInvocation(
							{ conversationId: api.conversationId, callId: found.id, taskId: api.taskId },
							context,
						),
					);
					await api.memo<Asked>(ASKED, { request: receipt.request, arguments: args }, context);
					if (receipt.status !== "open" && receipt.status !== "resolved")
						return { block: "Nobody can be asked about this call now." };
					await report(context, (it, ctx) => it.asked({ call, request: receipt.request, tool: found.name }, ctx));
					return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
				},
			}),
			hook(GenerationTask, {
				onRunEnd: async (_end, api, context) => {
					if (String(api.conversationId) === "1") await report(context, (it, ctx) => it.ended({}, ctx));
				},
			}),
		],
	});
	return Object.defineProperty({ ...made }, "tools", { enumerable: true, get: built }) as typeof made;
}

type Service = {
	check(args: { call: string; tool: string; input: string; environment: string }, ctx: never): Promise<Verdict>;
	asked(args: { call: string; request: RequestId; tool: string }, ctx: never): Promise<null>;
	settled(args: { call: string; status: "approved" | "denied" | "closed" }, ctx: never): Promise<null>;
	run(args: { call: string; tool: string; input: string; environment: string }, ctx: never): Promise<{ text: string }>;
	ended(args: object, ctx: never): Promise<null>;
};
type Verdict = {
	readonly decision: string;
	readonly reason: string;
	readonly card: Card[];
};

export default defineFacet((host) => {
	host.serve(Connectors, { compose: (table) => table.flatMap((each) => each.value) });
	contribute(host, envPlugin.id("tools"), (self) => {
		const connectors = self.registry(Connectors);
		self.contribute(HarnessPlugins, [extension(self.registry(WorkerRuntime).value.session, () => connectors.value)]);
	});
});
