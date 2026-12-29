// What stands in place of content that is not there: loading, or why it can't be shown and the way on. A wait that
// goes long says so too, so nothing sits at "Loading" without a way out.
import { Button, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import styles from "./app.module.css";
import { messages } from "./messages.ts";

const LONG_MS = 10_000;

export function LoadState({ error, onRetry }: { readonly error?: string | undefined; readonly onRetry?: () => void }) {
	const { t } = useMessages(messages);
	const [long, setLong] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLong(true), LONG_MS);
		return () => clearTimeout(timer);
	}, []);
	const failed = error !== undefined;
	return (
		<output className={styles.pad} data-slack-load={failed ? "failed" : long ? "long" : "waiting"}>
			<Text>{failed ? t("loadFailed", error) : long ? t("loadingLong") : t("loading")}</Text>
			{failed || long ? (
				<Button hierarchy="secondary" onClick={onRetry ?? (() => location.reload())}>
					{failed && onRetry !== undefined ? t("tryAgain") : t("reload")}
				</Button>
			) : null}
		</output>
	);
}
