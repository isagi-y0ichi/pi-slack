// Rows: environments (settings and secret handles, never a secret), sessions' bindings, calls asked about, the audit.
import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	json,
	lt,
	map,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Config } from "./config.ts";
import { Entry } from "./contract.ts";
import { Binding } from "./link.ts";
import { envPlugin } from "./plugin.ts";

export const Row = obj({
	id: str(),
	config: Config,
	/** Secret name to the handle `Secrets` answered. */
	handles: map(str()),
	revision: int(),
	validUntil: int(),
	error: str(),
});
export type Row = Static<typeof Row>;

/** A call a person is asked about: `digest` is of exactly what would be sent. */
export const Call = obj({ digest: str(), request: str(), used: bool(), environment: str() });
export type Call = Static<typeof Call>;

const PAGE = 50;

export const EnvStore = envPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		envs: queries(Row, { one: obj({ id: str() }) }),
		get: method(obj({ id: str() }), union([Row, nul()])),
		all: method(obj({}), arr(Row)),
		put: method(Row),
		status: method(obj({ id: str(), revision: int(), validUntil: int(), error: str() })),
		drop: method(obj({ id: str() })),
		binding: method(obj({ session: str() }), union([Binding, nul()])),
		bind: method(obj({ session: str(), binding: union([Binding, nul()]) })),
		call: method(obj({ session: str(), call: str() }), union([Call, nul()])),
		putCall: method(obj({ session: str(), call: str(), row: Call })),
		/** The calls of a session a person was asked about. */
		calls: method(obj({ session: str() }), arr(Call)),
		/** Marks an unused call used; `false`: it already was. */
		claim: method(obj({ session: str(), call: str() }), bool()),
		/** A call a person denied in this run: the same one is refused without asking again. */
		isDenied: method(obj({ session: str(), digest: str() }), bool()),
		setDenied: method(obj({ session: str(), digest: str() })),
		clearDenied: method(obj({ session: str() })),
		record: method(obj({ environment: str(), entry: Entry })),
		entries: method(obj({ environment: str(), before: str() }), obj({ entries: arr(Entry), more: bool() })),
	},
});

const Envs = envPlugin.table("environments", {
	version: 1,
	columns: { id: str(), row: json(Row, { version: 1 }) },
	key: ["id"],
});
const Bindings = envPlugin.table("bindings", {
	version: 1,
	columns: { session: str(), binding: json(Binding, { version: 1 }) },
	key: ["session"],
});
const Denials = envPlugin.table("denials", {
	version: 1,
	columns: { session: str(), digest: str() },
	key: ["session", "digest"],
});
const Calls = envPlugin.table("calls", {
	version: 1,
	columns: { session: str(), call: str(), row: json(Call, { version: 1 }) },
	key: ["session", "call"],
});
const Audit = envPlugin.table("audit", {
	version: 1,
	columns: { environment: str(), id: str(), entry: json(Entry, { version: 1 }) },
	key: ["environment", "id"],
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EnvStore, (_params, self) => {
		const envs = self.table(Envs);
		const bindings = self.table(Bindings);
		const calls = self.table(Calls);
		const denials = self.table(Denials);
		const audit = self.table(Audit);
		return {
			envs: self.queries(
				envs,
				{ map: ({ row }) => row, reads: ["row"] },
				{ one: ({ id }: { id: string }) => query(Envs).where((row) => eq(row.id, id)) },
			),
			get: ({ id }, ctx) => self.tx(async (tx) => (await tx.get(envs, { id }))?.row ?? null, ctx),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const rows: Row[] = [];
					let after: string | undefined;
					do {
						const page = await tx.page(envs, query(Envs), 200, after === undefined ? undefined : { after });
						rows.push(...page.items.map((each) => each.row));
						after = page.next;
					} while (after !== undefined);
					return rows;
				}, ctx),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(envs, { id: row.id, row });
					return null;
				}, ctx),
			status: ({ id, revision, validUntil, error }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(envs, { id }))?.row;
					// A status of settings since changed is not theirs.
					if (row?.revision !== revision) return null;
					if (row.validUntil !== validUntil || row.error !== error)
						tx.put(envs, { id, row: { ...row, validUntil, error } });
					return null;
				}, ctx),
			drop: ({ id }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(envs, { id });
					let after: string | undefined;
					do {
						const page = await tx.page(
							audit,
							query(Audit).where((row) => eq(row.environment, id)),
							200,
							after === undefined ? undefined : { after },
						);
						for (const each of page.items) tx.delete(audit, { environment: id, id: each.id });
						after = page.next;
					} while (after !== undefined);
					return null;
				}, ctx),
			binding: ({ session }, ctx) =>
				self.tx(async (tx) => (await tx.get(bindings, { session }))?.binding ?? null, ctx),
			bind: ({ session, binding }, ctx) =>
				self.tx(async (tx) => {
					if (binding === null) tx.delete(bindings, { session });
					else tx.put(bindings, { session, binding });
					return null;
				}, ctx),
			call: ({ session, call }, ctx) =>
				self.tx(async (tx) => (await tx.get(calls, { session, call }))?.row ?? null, ctx),
			putCall: ({ session, call, row }, ctx) =>
				self.tx(async (tx) => {
					tx.put(calls, { session, call, row });
					return null;
				}, ctx),
			calls: ({ session }, ctx) =>
				self.tx(
					async (tx) =>
						(
							await tx.page(
								calls,
								query(Calls).where((row) => eq(row.session, session)),
								200,
							)
						).items.map((each) => each.row),
					ctx,
				),
			isDenied: (key, ctx) => self.tx(async (tx) => (await tx.get(denials, key)) !== undefined, ctx),
			setDenied: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(denials, row);
					return null;
				}, ctx),
			clearDenied: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const found = await tx.page(
						denials,
						query(Denials).where((row) => eq(row.session, session)),
						200,
					);
					for (const row of found.items) tx.delete(denials, row);
					return null;
				}, ctx),
			claim: ({ session, call }, ctx) =>
				self.tx(async (tx) => {
					const found = (await tx.get(calls, { session, call }))?.row;
					if (found === undefined || found.used) return false;
					tx.put(calls, { session, call, row: { ...found, used: true } });
					return true;
				}, ctx),
			record: ({ environment, entry }, ctx) =>
				self.tx(async (tx) => {
					tx.put(audit, { environment, id: entry.id, entry });
					return null;
				}, ctx),
			entries: ({ environment, before }, ctx) =>
				self.tx(async (tx) => {
					const { items, next } = await tx.page(
						audit,
						query(Audit)
							.where((row) => eq(row.environment, environment))
							.where((row) => lt(row.id, before === "" ? "~" : before))
							.orderBy((row) => row.id, "desc"),
						PAGE,
					);
					return { entries: items.map((each) => each.entry), more: next !== undefined };
				}, ctx),
		};
	});
}
