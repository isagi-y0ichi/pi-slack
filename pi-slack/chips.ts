// The search field's chips. Pure: the query string is the truth; a token is one word or quoted phrase of it.
import { parseQuery, type QueryError } from "./search-query.ts";

const TOKEN = /-?"[^"]*"?|[^\s"]+/g;

export const tokensOf = (query: string): string[] => query.match(TOKEN) ?? [];

export const queryOf = (tokens: readonly string[]): string => tokens.filter((token) => token !== "").join(" ");

export type Shown =
	| { readonly kind: "text" }
	| {
			readonly kind: "chip";
			readonly negated: boolean;
			/** The modifier; `text`: a quoted phrase. */
			readonly key: string;
			readonly value: string;
	  }
	| { readonly kind: "error"; readonly code: QueryError["code"] };

/** How a finished token is drawn: plain words stay words, modifiers and phrases are chips. */
export function chipOf(token: string, today: string): Shown {
	const negated = token.length > 1 && token.startsWith("-");
	const body = negated ? token.slice(1) : token;
	const { error } = parseQuery(token, today);
	if (error !== null) return { kind: "error", code: error.code };
	if (body.startsWith('"')) return { kind: "chip", negated, key: "text", value: body.slice(1, -1) };
	const match = /^([a-z]+):(?!\/\/)(.+)$/i.exec(body);
	if (match === null) return { kind: "text" };
	return { kind: "chip", negated, key: match[1]!.toLowerCase(), value: match[2]! };
}

/** A date as a chip writes it: today and yesterday as words, else like `28 Dec`, with the year if not this one. */
export function readableDay(value: string, today: string, locale?: string): string {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.toLowerCase();
	return new Intl.DateTimeFormat(locale, {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
		...(value.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
	}).format(Date.parse(`${value}T00:00:00Z`));
}
