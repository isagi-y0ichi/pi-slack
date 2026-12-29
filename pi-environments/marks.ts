// Characters that are there but can't be seen, or reorder what is: a card shows each as its code. Pure.

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u115f\u1160\u3164\uffa0]/gu;

/** Text cut where a hidden character stands, each of them as its code; a line break or a tab is no secret. */
export function marked(text: string): readonly { readonly text: string; readonly hidden: boolean }[] {
	const out: { text: string; hidden: boolean }[] = [];
	let from = 0;
	for (const match of text.matchAll(HIDDEN)) {
		if (match[0] === "\n" || match[0] === "\t") continue;
		if (match.index > from) out.push({ text: text.slice(from, match.index), hidden: false });
		const code = match[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
		out.push({ text: `\\u{${code}}`, hidden: true });
		from = match.index + match[0].length;
	}
	if (from < text.length) out.push({ text: text.slice(from), hidden: false });
	return out;
}

export const hiddenIn = (...texts: readonly string[]) =>
	texts.reduce((sum, text) => sum + marked(text).filter((each) => each.hidden).length, 0);
