// The faces: an agent's pixel character, a person's initial.
import { createContext, useContext } from "react";
import styles from "./app.module.css";
import { avatarCells } from "./avatar.ts";
import { faceCells, isFace } from "./faces.ts";

/** Each agent's stored colour, by handle. */
export const Tones = createContext<ReadonlyMap<string, number>>(new Map());

export function Avatar({
	handle,
	large,
	tone: given,
}: {
	readonly handle: string;
	readonly large?: boolean;
	/** Shown in place of the stored one: a face being picked. */
	readonly tone?: number;
}) {
	const stored = useContext(Tones).get(handle);
	const tone = given ?? stored;
	return (
		<span aria-hidden="true" className={styles.avatar} data-large={large === true ? "" : undefined}>
			<svg shapeRendering="crispEdges" viewBox="0 0 5 5">
				<title>{handle}</title>
				{(isFace(tone)
					? faceCells(tone)
					: avatarCells(handle, tone === undefined || tone < 1 || tone > 4 ? undefined : tone)
				).map(({ x, y, colour }) => (
					<rect
						fill={`var(--semantic-color-logo-symbol-${colour})`}
						height="1"
						key={`${x}-${y}`}
						width="1"
						x={x}
						y={y}
					/>
				))}
			</svg>
		</span>
	);
}

export function Initial({ name }: { readonly name: string }) {
	return (
		<span aria-hidden="true" className={styles.avatar} data-person="">
			{[...name][0]?.toUpperCase() ?? "?"}
		</span>
	);
}
