// Notes to self: the reader's own log, which only their own calls read or change.
import { Button, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { Attachments, useAttach, useFiles } from "./attach.tsx";
import { Composer } from "./composer.tsx";
import type { Note } from "./contract.ts";
import type { Office } from "./data.ts";
import { LoadState } from "./load-state.tsx";
import { messages } from "./messages.ts";
import { Days, Line, useStayAtEnd } from "./said.tsx";

/** The reader's notes, newest first, and the calls that change them. */
export function useNotes(office: Office, on: boolean) {
	const keep = office.held?.can.keep;
	const action = useAction(office.held);
	// Reloads have an action of their own: one may start while a save is out, and neither refuses the other.
	const loading = useAction(office.held);
	const [page, setPage] = useState<{ readonly notes: readonly Note[]; readonly more: boolean }>();
	const turn = useRef(0);
	/** Reads the notes again; the last one asked for shows. `also` runs with it, so both show at once. */
	const fresh = useCallback(
		async (ctx: Parameters<Parameters<typeof action.run>[0]>[0], also?: () => void) => {
			if (keep === undefined) return;
			turn.current += 1;
			const mine = turn.current;
			const next = await keep.notes({}, ctx);
			if (mine === turn.current) setPage(next);
			also?.();
		},
		[keep],
	);
	const { overlap } = loading;
	useEffect(() => {
		if (on) overlap((ctx) => fresh(ctx));
	}, [on, fresh, overlap]);
	const retry = useCallback(() => overlap((ctx) => fresh(ctx)), [fresh, overlap]);
	return { keep, action, page, setPage, fresh, retry, loadError: loading.error };
}
export type Notes = ReturnType<typeof useNotes>;

export function NotesView({ notes, name }: { readonly notes: Notes; readonly name: string }) {
	const { t } = useMessages(messages);
	const { keep, action, page, setPage, fresh, retry, loadError } = notes;
	const [editing, setEditing] = useState<{ readonly id: string; readonly text: string }>();
	const end = useRef<HTMLDivElement>(null);
	const newest = page?.notes[0]?.id;
	const attached = useFiles("notes", `${newest ?? ""}:${page?.notes.length ?? 0}`);
	const attach = useAttach("notes");
	useStayAtEnd(end, newest);
	if (page === undefined || keep === undefined) return <LoadState error={loadError} onRetry={retry} />;
	const rows = [...page.notes].reverse();
	return (
		<>
			<div className={styles.scroll} data-slack-notes="">
				<div className={styles.messages}>
					{page.more && rows[0] !== undefined ? (
						<Button
							hierarchy="tertiary"
							onClick={() =>
								action.run(async (ctx) => {
									const older = await keep.notes({ before: rows[0]!.id }, ctx);
									setPage({ notes: [...page.notes, ...older.notes], more: older.more });
								})
							}
							pending={action.pending}
						>
							{t("older")}
						</Button>
					) : null}
					{rows.length === 0 ? <p className={styles.empty}>{t("notesEmpty")}</p> : null}
					<Days rows={rows.map((note) => ({ ...note, author: { kind: "person", name } }))}>
						{(note, head) => (
							<Line
								actions={{ copy: note.text }}
								aside={
									<span className={styles.noteActions}>
										{note.edited ? <span className={styles.note}>{t("edited")}</span> : null}
										<span className={styles.hoverActions}>
											<button
												className={styles.link}
												disabled={action.pending}
												onClick={() => setEditing(note)}
												type="button"
											>
												{t("edit")}
											</button>
											<button
												className={styles.link}
												disabled={action.pending}
												onClick={() =>
													action.run(async (ctx) => {
														await keep.deleteNote({ id: note.id }, ctx);
														await fresh(ctx);
													})
												}
												type="button"
											>
												{t("delete")}
											</button>
										</span>
									</span>
								}
								at={note.at}
								author={note.author}
								head={head}
								key={note.id}
								text={editing?.id === note.id ? "" : note.text}
							>
								<Attachments files={attached.filter((file) => file.message === note.id)} scope="notes" />
								{editing?.id === note.id ? (
									<div className={styles.fields}>
										<TextArea
											aria-label={t("edit")}
											onValueChange={(text: string) => setEditing({ id: note.id, text })}
											rows={3}
											value={editing.text}
										/>
										<div className={styles.formEnd}>
											<Button hierarchy="tertiary" onClick={() => setEditing(undefined)}>
												{t("cancel")}
											</Button>
											<Button
												disabled={editing.text.trim() === ""}
												pending={action.pending}
												onClick={() =>
													action.run(async (ctx) => {
														await keep.editNote({ id: note.id, text: editing.text.trim() }, ctx);
														await fresh(ctx, () => setEditing(undefined));
													})
												}
											>
												{t("save")}
											</Button>
										</div>
									</div>
								) : null}
							</Line>
						)}
					</Days>
					<div ref={end} />
				</div>
			</div>
			<ErrorLine text={action.error ?? loadError} />
			<Composer
				attach={attach}
				failed={action.error !== undefined}
				label={t("notePlaceholder")}
				pending={action.pending}
				send={(text, sent, files, request) =>
					action.run(async (ctx) => {
						await keep.addNote(files.length > 0 ? { text, files, request } : { text, request }, ctx);
						sent();
						await fresh(ctx);
					})
				}
			/>
		</>
	);
}
