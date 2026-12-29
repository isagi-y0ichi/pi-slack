// What can be done with one message: shown on hover, focus or a long press, over room the row keeps for it.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import styles from "./app.module.css";
import { messages } from "./messages.ts";

export type Actions = {
	readonly copy: string;
	/** The address of this message; absent: none. */
	readonly link?: string | undefined;
	readonly save?: (() => Promise<unknown>) | undefined;
	readonly ask?: (() => void) | undefined;
};

const ICONS = {
	copy: "M5 5h8v8H5z M3 11V3h8",
	link: "M7 9a3 3 0 0 0 4 0l2-2a3 3 0 0 0-4-4L8 4 M9 7a3 3 0 0 0-4 0L3 9a3 3 0 0 0 4 4l1-1",
	save: "M4 2h8v12l-4-3-4 3z",
	ask: "M2 3h12v8H7l-3 3v-3H2z",
} as const;

export function MessageActions({ copy, link, save, ask }: Actions) {
	const { t } = useMessages(messages);
	const [done, setDone] = useState("");
	const timer = useRef<number>(undefined);
	const said = (word: string) => {
		setDone(word);
		clearTimeout(timer.current);
		timer.current = window.setTimeout(() => setDone(""), 2000);
	};
	const run = (work: () => Promise<unknown>, word: string) => () =>
		void work().then(
			() => said(word),
			() => said(t("actionFailed")),
		);
	const button = (name: keyof typeof ICONS, label: string, onClick: () => void) => (
		<button aria-label={label} data-slack-action={name} onClick={onClick} title={label} type="button">
			<svg aria-hidden="true" fill="none" height="14" stroke="currentColor" viewBox="0 0 16 16" width="14">
				<path d={ICONS[name]} />
			</svg>
		</button>
	);
	return (
		<span className={styles.rowActions} data-slack-actions="">
			<span aria-live="polite" className={styles.actionSaid}>
				{done}
			</span>
			{button(
				"copy",
				t("copyText"),
				run(() => navigator.clipboard.writeText(copy), t("copied")),
			)}
			{link === undefined
				? null
				: button(
						"link",
						t("copyLink"),
						run(() => navigator.clipboard.writeText(link), t("copied")),
					)}
			{save === undefined ? null : button("save", t("saveToNotes"), run(save, t("saved")))}
			{ask === undefined ? null : button("ask", t("askAgent"), ask)}
		</span>
	);
}

/** A press held on a touch screen shows the row's actions, by giving the row the focus. */
export function useLongPress() {
	const timer = useRef<number>(undefined);
	const stop = () => clearTimeout(timer.current);
	return {
		onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
			if (event.pointerType !== "touch") return;
			const row = event.currentTarget;
			timer.current = window.setTimeout(() => row.focus({ preventScroll: true }), 450);
		},
		onPointerUp: stop,
		onPointerCancel: stop,
		onPointerMove: stop,
	};
}
