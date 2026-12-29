// The drawn faces: whole, different, and stored where they were.
import assert from "node:assert/strict";
import { it } from "node:test";
import { FACE_MAX, FACES, faceCells, isFace, toneOfFace } from "../faces.ts";

it("draws every face as five rows of five, each its own", () => {
	for (const { id, rows } of FACES) {
		assert.equal(rows.length, 5, id);
		for (const row of rows) assert.match(row, /^[1-4.]{5}$/, id);
		assert.ok(faceCells(toneOfFace(FACES.findIndex((each) => each.id === id))).length >= 8, id);
	}
	assert.equal(new Set(FACES.map(({ rows }) => rows.join())).size, FACES.length);
	assert.equal(new Set(FACES.map(({ id }) => id)).size, FACES.length);
});

it("keeps stored numbers apart from automatic colours", () => {
	for (const tone of [undefined, 0, 1, 4, 100, FACE_MAX + 1]) assert.equal(isFace(tone), false, String(tone));
	assert.equal(toneOfFace(0), 101);
	assert.ok(isFace(101) && isFace(FACE_MAX));
	// Stored by place in the list: these must never move.
	assert.deepEqual(
		FACES.slice(0, 3).map(({ id }) => id),
		["pi", "robot", "cat"],
	);
});
