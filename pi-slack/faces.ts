// The faces a person can pick for an agent: 5 by 5 pictures in Pi's four colours, drawn for this plugin.
import type { Cell, Colour } from "./avatar.ts";

/** Each row a string of colours, "." empty. The order is stored by index: add at the end, never reorder. */
export const FACES = [
	{ id: "pi", rows: ["11111", ".1.1.", ".1.1.", ".1.1.", ".1.11"] },
	{ id: "robot", rows: ["..3..", "11111", "13131", "11111", ".1.1."] },
	{ id: "cat", rows: ["2...2", "22222", "23232", "22222", ".222."] },
	{ id: "ghost", rows: [".444.", "42424", "44444", "44444", "4.4.4"] },
	{ id: "owl", rows: ["3...3", "33333", "31313", "33233", ".333."] },
	{ id: "bug", rows: ["1.1.1", ".222.", "12321", ".222.", "1.1.1"] },
	{ id: "rocket", rows: ["..2..", ".444.", ".414.", "24442", "..3.."] },
	{ id: "planet", rows: [".111.", "11111", "33333", "11111", ".111."] },
	{ id: "star", rows: ["..3..", "33333", ".333.", "33.33", "3...3"] },
	{ id: "crown", rows: ["3...3", "3.3.3", "33333", "32123", "33333"] },
	{ id: "key", rows: [".....", "333..", "3.333", "333.3", "....."] },
	{ id: "shield", rows: ["11111", "11311", "13331", ".131.", "..1.."] },
	{ id: "heart", rows: ["22.22", "22222", "22222", ".222.", "..2.."] },
	{ id: "flame", rows: ["..2..", "..22.", ".2222", "22332", ".233."] },
	{ id: "leaf", rows: ["..444", ".4414", "44144", "4144.", "1.4.."] },
] as const satisfies readonly { readonly id: string; readonly rows: readonly string[] }[];

export type FaceId = (typeof FACES)[number]["id"];

/** A picked face is stored where an automatic one's colour (1 to 4) is: 101 is the first. */
const BASE = 101;
export const FACE_MAX = BASE + FACES.length - 1;
export const toneOfFace = (index: number) => BASE + index;
export const isFace = (tone: number | undefined): tone is number =>
	tone !== undefined && tone >= BASE && tone <= FACE_MAX;

export const faceCells = (tone: number): Cell[] =>
	FACES[tone - BASE]!.rows.flatMap((row, y) =>
		[...row].flatMap((mark, x) => (mark === "." ? [] : [{ x, y, colour: Number(mark) as Colour }])),
	);
