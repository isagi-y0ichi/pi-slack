// Attaching files to a channel message or a note, and showing them.
import { IconButton } from "@earendil-works/elanor-react";
import type { PersonId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { FILE_MAX, FILES_MAX, type FileInfo, SlackFiles } from "./contract-files.ts";
import { messages } from "./messages.ts";

const NONE: readonly never[] = [];

function useFilesHeld() {
	const me = useMe();
	const person = me !== undefined && "person" in me ? (me.person as PersonId) : undefined;
	const hold = useHeld(SlackFiles, person === undefined ? undefined : { person }, NONE);
	return hold.kind === "ready" ? hold.held : undefined;
}

export function sizeOf(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The sent files of `scope`, read again when `stamp` changes. */
export function useFiles(scope: string, stamp: string): readonly FileInfo[] {
	const held = useFilesHeld();
	const list = held?.plain.list;
	const action = useAction(held);
	const [found, setFound] = useState<readonly FileInfo[]>(NONE);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new stamp asks again.
	useEffect(() => {
		if (list === undefined) return;
		action.overlap(async (ctx) => {
			setFound(await list({ scope }, ctx));
		});
	}, [list, scope, stamp, action.overlap]);
	return found;
}

type Pending = {
	readonly key: string;
	readonly name: string;
	readonly size: number;
	readonly sent: number;
	readonly id?: string;
	readonly error?: "large" | "failed";
};

/** `PUT`s `file` at `url`; the status, or 0 when no answer came. */
function put(url: string, file: File, abort: AbortSignal, progress: (sent: number) => void) {
	return new Promise<number>((resolve) => {
		const request = new XMLHttpRequest();
		request.upload.onprogress = (event) => progress(event.loaded);
		request.onload = () => resolve(request.status);
		request.onerror = () => resolve(0);
		request.onabort = () => resolve(0);
		abort.addEventListener("abort", () => request.abort(), { once: true });
		request.open("PUT", url);
		request.send(file);
	});
}

/** The files waiting to be sent from one composer. */
export function useAttach(scope: string, log?: string) {
	const held = useFilesHeld();
	const action = useAction(held);
	const [items, setItems] = useState<readonly Pending[]>(NONE);
	const [full, setFull] = useState(false);
	const count = useRef(0);
	const aborts = useRef(new Map<string, AbortController>());
	const patch = useCallback((key: string, change: Partial<Pending>) => {
		setItems((now) => now.map((each) => (each.key === key ? { ...each, ...change } : each)));
	}, []);
	useEffect(() => {
		count.current = items.length;
	}, [items]);
	/** Files taken while the connection was not there yet: uploaded once it is. */
	const queued = useRef<{ readonly key: string; readonly file: File }[]>([]);
	const start = held?.plain.start;
	const { overlap } = action;
	const upload = useCallback(() => {
		if (start === undefined) return;
		for (const { key, file } of queued.current.splice(0)) {
			const abort = new AbortController();
			aborts.current.set(key, abort);
			overlap(async (ctx) => {
				try {
					const slot = await start({ scope, name: file.name, size: file.size, ...(log && { log }) }, ctx);
					const status = await put(slot.url, file, abort.signal, (sent) => patch(key, { sent }));
					patch(key, status === 200 ? { id: slot.id, sent: file.size } : { error: "failed" });
				} catch (error) {
					patch(key, { error: "failed" });
					throw error;
				}
			});
		}
	}, [start, scope, log, overlap, patch]);
	useEffect(() => upload(), [upload]);
	const add = (files: Iterable<File>) => {
		setFull(false);
		for (const file of files) {
			if (count.current >= FILES_MAX) {
				setFull(true);
				break;
			}
			count.current += 1;
			const key = crypto.randomUUID();
			const large = file.size > FILE_MAX;
			const item = { key, name: file.name, size: file.size, sent: 0, ...(large && { error: "large" as const }) };
			setItems((now) => [...now, item]);
			if (!large) queued.current.push({ key, file });
		}
		upload();
	};
	const remove = (key: string) => {
		queued.current = queued.current.filter((each) => each.key !== key);
		aborts.current.get(key)?.abort();
		const id = items.find((each) => each.key === key)?.id;
		const drop = held?.plain.drop;
		setItems((now) => now.filter((each) => each.key !== key));
		setFull(false);
		if (id !== undefined && drop !== undefined)
			action.overlap(async (ctx) => {
				await drop({ scope, id }, ctx);
			});
	};
	const ids = items.flatMap((each) => (each.id === undefined ? [] : [each.id]));
	return {
		items,
		full,
		add,
		remove,
		ids,
		/** Something is still uploading or failed: sending waits for it, or for its removal. */
		waiting: ids.length !== items.length,
		/** Forgets what was sent. */
		sent: (gone: readonly string[]) =>
			setItems((now) => now.filter((each) => each.id === undefined || !gone.includes(each.id))),
	};
}
export type Attach = ReturnType<typeof useAttach>;

export function FileIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="16" stroke="currentColor" viewBox="0 0 16 16" width="16">
			<path d="M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13" />
		</svg>
	);
}

/** The chips of the files waiting in a composer. */
export function PendingFiles({ attach }: { readonly attach: Attach }) {
	const { t } = useMessages(messages);
	if (attach.items.length === 0 && !attach.full) return null;
	return (
		<div className={styles.pendingFiles} data-slack-pending="">
			{attach.items.map((each) => (
				<div className={styles.fileChip} data-error={each.error} data-slack-file-chip={each.name} key={each.key}>
					<FileIcon />
					<span className={styles.fileName} title={each.name}>
						{each.name}
					</span>
					<span className={styles.fileSize}>
						{each.error === "large"
							? t("fileLarge", sizeOf(each.size))
							: each.error === "failed"
								? t("fileFailed")
								: sizeOf(each.size)}
					</span>
					<IconButton aria-label={t("removeFile", each.name)} onClick={() => attach.remove(each.key)}>
						<span aria-hidden="true">×</span>
					</IconButton>
					{each.id === undefined && each.error === undefined ? (
						<progress aria-label={t("uploading", each.name)} max={each.size || 1} value={each.sent} />
					) : null}
				</div>
			))}
			{attach.full ? (
				<span className={styles.note} role="alert">
					{t("filesFull", FILES_MAX)}
				</span>
			) : null}
		</div>
	);
}

/** The files under a message or note. */
export function Attachments({ files, scope }: { readonly files: readonly FileInfo[]; readonly scope: string }) {
	if (files.length === 0) return null;
	return (
		<div className={styles.files}>
			{files.map((file) => (
				<Attachment file={file} key={file.id} scope={scope} />
			))}
		</div>
	);
}

/** Addresses last an hour: one is asked again before then. */
const RENEW_MS = 50 * 60 * 1000;

function Attachment({ file, scope }: { readonly file: FileInfo; readonly scope: string }) {
	const { t } = useMessages(messages);
	const held = useFilesHeld();
	const link = held?.plain.link;
	const action = useAction(held);
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (link === undefined) return;
		const ask = () =>
			action.overlap(async (ctx) => {
				setUrl((await link({ scope, id: file.id }, ctx)).url);
			});
		ask();
		const timer = setInterval(ask, RENEW_MS);
		return () => clearInterval(timer);
	}, [link, scope, file.id, action.overlap]);
	if (file.mime.startsWith("image/"))
		return (
			<a
				className={styles.thumb}
				data-slack-image={file.name}
				href={url}
				rel="noreferrer"
				target="_blank"
				title={`${file.name} · ${sizeOf(file.size)}`}
			>
				{url === undefined ? null : <img alt={file.name} height={160} src={url} width={240} />}
			</a>
		);
	return (
		<div className={styles.fileRow} data-slack-file={file.name}>
			<FileIcon />
			<span className={styles.fileName} title={file.name}>
				{file.name}
			</span>
			<span className={styles.fileSize}>{sizeOf(file.size)}</span>
			<a className={styles.link} download={file.name} href={url}>
				{t("download")}
			</a>
		</div>
	);
}
