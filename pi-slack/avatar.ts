// An agent's face from its handle: a left-right symmetric pixel character on a 5 by 5 grid, in the brand colours.
// Silhouette, eyes, mouth and the main colour vary on their own, so two faces differ in more than one way.

export type Colour = 1 | 2 | 3 | 4;
export type Cell = { readonly x: number; readonly y: number; readonly colour: Colour };

/** Half rows as bits of columns 0, 1 and 2 (the middle), mirrored onto 3 and 4, one choice a row. */
const TOPS = [0b001, 0b010, 0b011, 0b101, 0b100, 0b111, 0b110] as const;
const BROWS = [0b011, 0b111, 0b110] as const;
const CHEEKS = [0b111, 0b011, 0b101] as const;
const CHINS = [0b111, 0b011, 0b001, 0b110] as const;
const FEET = [0b101, 0b010, 0b011, 0b100, 0b001, 0b110] as const;

/** Eyes: the row they sit in and their columns. */
const EYES = [
	{ row: 1, bits: 0b100 },
	{ row: 1, bits: 0b010 },
	{ row: 2, bits: 0b010 },
	{ row: 1, bits: 0b001 },
	{ row: 2, bits: 0b100 },
	{ row: 1, bits: 0b011 },
] as const;

const MOUTHS = [0b000, 0b001, 0b011] as const;

/** Picked so the faces of common handles stay apart (see the pairwise test). */
const SALT = 21;

/** FNV-1a, with a final mix so that handles that share a start don't share faces. */
function hash(text: string): number {
	let value = 0x811c9dc5 ^ SALT;
	for (const char of text) value = Math.imul(value ^ char.codePointAt(0)!, 0x01000193) >>> 0;
	value = Math.imul(value ^ (value >>> 16), 0x85ebca6b) >>> 0;
	value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35) >>> 0;
	return (value ^ (value >>> 16)) >>> 0;
}

const lit = (bits: number, x: number) => ((bits >> (2 - Math.min(x, 4 - x))) & 1) === 1;

/** `tone`: the stored main colour, which keeps neighbours apart; without one the handle picks. */
export function avatarCells(handle: string, tone?: number): Cell[] {
	const pick = <T>(part: string, from: readonly T[]): T => from[hash(`${part}:${handle}`) % from.length]!;
	const body = (tone as Colour | undefined) ?? pick("body", [1, 2, 3, 4] as const);
	const accent = pick(
		"accent",
		([1, 2, 3, 4] as const).filter((colour) => colour !== body),
	);
	const shape = [
		pick("top", TOPS),
		pick("brow", BROWS),
		pick("cheek", CHEEKS),
		pick("chin", CHINS),
		pick("feet", FEET),
	];
	const eyes = pick("eyes", EYES);
	const mouth = pick("mouth", MOUTHS);
	return shape.flatMap((bits, y) =>
		[0, 1, 2, 3, 4].flatMap((x) => {
			const marked = (y === eyes.row && lit(eyes.bits, x)) || (y === 3 && lit(mouth, x) && lit(bits, x));
			if (!marked && !lit(bits, x)) return [];
			return [{ x, y, colour: marked ? accent : body }];
		}),
	);
}

/** A new agent's colour: the one fewest of its channels' members have, then the one fewest agents have. */
export function colourFor(
	member: string,
	rosters: readonly (readonly string[])[],
	tones: ReadonlyMap<string, number>,
): Colour {
	const near = rosters.filter((members) => members.includes(member)).flat();
	const used = (colour: Colour, among: Iterable<string>) =>
		[...among].filter((each) => tones.get(each) === colour).length;
	const cost = (colour: Colour) => used(colour, near) * 1000 + used(colour, tones.keys());
	return ([1, 2, 3, 4] as const).reduce((best, colour) => (cost(colour) < cost(best) ? colour : best));
}
