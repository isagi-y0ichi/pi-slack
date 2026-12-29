// Whether a button stood still long enough to have been aimed at: cards that fill in or arrive move the ones around
// them, and a press meant for one must not decide another.
import { type MouseEvent, type RefObject, useCallback, useEffect, useRef } from "react";

/** How long a button must have stood still, in ms. */
export const STILL = 700;
const LOOK = 100;

/** Answers, for a press on something inside `box`, whether `box` has stood still. A key's press always counts. */
export function useStill(box: RefObject<HTMLElement | null>): (event: MouseEvent) => boolean {
	const last = useRef({ top: Number.NaN, left: Number.NaN, moved: 0 });
	const look = useCallback(() => {
		const rect = box.current?.getBoundingClientRect();
		if (rect === undefined) return;
		const { top, left } = last.current;
		if (Math.abs(rect.top - top) < 2 && Math.abs(rect.left - left) < 2) return;
		last.current = { top: rect.top, left: rect.left, moved: performance.now() };
	}, [box]);
	useEffect(() => {
		look();
		const timer = setInterval(look, LOOK);
		return () => clearInterval(timer);
	}, [look]);
	return useCallback(
		(event) => {
			// `detail` is 0 for Enter, Space and assistive technology: those follow the focus, not a place.
			if (event.detail === 0) return true;
			look();
			return performance.now() - last.current.moved >= STILL;
		},
		[look],
	);
}
