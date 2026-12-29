// The Home tile: an original speech bubble on the brand's pixel grid.
import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { SlackApp } from "./contract.ts";
import { messages } from "./messages.ts";

/** A bubble with its tail at the lower left, three dots said inside it. */
const BUBBLE: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 1, "coral"],
		[0, 2, "coral"],
		[0, 3, "coral"],
		[1, 0, "coral"],
		[1, 4, "blue"],
		[2, 0, "yellow"],
		[2, 1, "yellow"],
		[2, 2, "cyan"],
		[2, 3, "blue"],
		[2, 4, "blue"],
		[3, 1, "yellow"],
		[3, 2, "cyan"],
		[3, 3, "cyan"],
		[4, 0, "yellow"],
	],
};

export function SlackTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("app");
	useLayoutEffect(() => {
		onTile({ title, glyph: BUBBLE, path: homePath([], SlackApp) });
	}, [onTile, title]);
	return null;
}
