// What every token source must do. Run it on yours from a `node:test` case: `await conformance(source, setup)`.
import assert from "node:assert/strict";
import { type SourceContext, SourceError, type Token, type TokenSource } from "./source.ts";

export type Setup = {
	/** A context in which the source can get a token. */
	readonly working: () => SourceContext;
	/** One in which its service refuses. */
	readonly failing: () => SourceContext;
	/** The secrets the working context holds. */
	readonly secrets: readonly string[];
};

export async function conformance(source: TokenSource, setup: Setup): Promise<Token> {
	assert.match(source.id, /^[a-z0-9.-]+$/, "an id of lowercase letters, digits, dots and dashes");
	assert.ok(source.title.length > 0);
	const context = setup.working();
	const got = await source.get(context);
	assert.ok(typeof got.token === "string" && got.token.length >= 4, "a token");
	assert.ok(got.expiresAt > context.now(), "an expiry in the future, in epoch ms");
	const none = { ...context, secret: async () => undefined };
	if (source.secrets.some((each) => each.required))
		await assert.rejects(() => source.get(none), SourceError, "a missing required secret is a SourceError");
	await assert.rejects(
		() => source.get(setup.failing()),
		(error: Error) => {
			assert.ok(error instanceof SourceError, "a refusal is a SourceError");
			for (const secret of [...setup.secrets, got.token])
				assert.ok(!error.message.includes(secret), "no secret in an error");
			return true;
		},
	);
	source.invalidate?.();
	assert.ok((await source.get(setup.working())).token, "works again after invalidate");
	return got;
}
