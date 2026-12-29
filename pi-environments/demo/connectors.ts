// The demo's connectors. The registry is named, not imported: the demo depends on no code of the plugin's.
import { obj, plugin, type Schema, str } from "@earendil-works/pi-roam/v1";

type Connector = {
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly input: Schema<unknown>;
	readonly effect?: "read" | "change";
	summary(input: never): string;
	request(input: never): { method: string; path: string };
};

export const Connectors = plugin("isagi.environments").registry<readonly Connector[], readonly Connector[]>(
	"connectors",
	{
		version: 1,
	},
);

const service = obj({ service: str({ min: 1, max: 60 }) });
const at = (name: string) => `/api/services/${encodeURIComponent(name)}`;

export const CONNECTORS: readonly Connector[] = [
	{
		name: "services.list",
		title: "List services",
		description: "Lists the services of the environment with their status.",
		input: obj({}),
		effect: "read",
		summary: () => "List all services",
		request: () => ({ method: "GET", path: "/api/services" }),
	},
	{
		name: "services.status",
		title: "Read a service's status",
		description: "Reads one service's status.",
		input: service,
		effect: "read",
		summary: ({ service }: { service: string }) => `Read the status of ${service}`,
		request: ({ service }: { service: string }) => ({ method: "GET", path: at(service) }),
	},
	{
		name: "services.restart",
		title: "Restart a service",
		description: "Restarts one service.",
		input: service,
		effect: "change",
		summary: ({ service }: { service: string }) => `Restart the ${service} service`,
		request: ({ service }: { service: string }) => ({ method: "POST", path: `${at(service)}/restart` }),
	},
];
