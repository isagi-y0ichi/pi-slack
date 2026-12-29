// The agent member's make form and settings form: the same fields.
import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type MakeProps,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useContext, useId, useMemo, useState } from "react";
import styles from "./app.module.css";
import { Avatar, Tones } from "./avatar-view.tsx";
import type { Member, MemberKind } from "./contract.ts";
import { FACES, isFace, toneOfFace } from "./faces.ts";
import { HANDLE_PATTERN } from "./mentions.ts";
import { messages } from "./messages.ts";

/** The form's values as typed: lists one per line. */
type Draft = Record<keyof Member, string>;

const HANDLE = new RegExp(HANDLE_PATTERN);

const lines = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");

const memberOf = (draft: Draft): Member => ({
	handle: draft.handle.trim().replace(/^@/, ""),
	role: draft.role.trim(),
	instructions: draft.instructions.trim(),
	skills: lines(draft.skills),
	files: lines(draft.files),
});

const draftOf = (member: Partial<Member>): Draft => ({
	handle: member.handle ?? "",
	role: member.role ?? "",
	instructions: member.instructions ?? "",
	skills: member.skills?.join("\n") ?? "",
	files: member.files?.join("\n") ?? "",
});

/** The faces to pick from: the automatic one, drawn from the handle as it is typed, then the drawn ones. */
function FacePicker({
	handle,
	value,
	disabled,
	onPick,
}: {
	readonly handle: string;
	readonly value: number;
	readonly disabled: boolean;
	readonly onPick: (face: number) => void;
}) {
	const { t } = useMessages(messages);
	const name = useId();
	const choices = [
		{ face: 0, label: t("faceAuto") },
		...FACES.map(({ id }, at) => ({ face: toneOfFace(at), label: t(`face_${id}`) })),
	];
	return (
		<fieldset className={styles.facePicker} disabled={disabled}>
			<legend>{t("icon")}</legend>
			<div>
				{choices.map(({ face, label }) => (
					<label data-slack-face={face} key={face} title={label}>
						<input
							aria-label={label}
							checked={value === face}
							name={name}
							onChange={() => onPick(face)}
							type="radio"
							value={face}
						/>
						<Avatar handle={handle || "agent"} tone={face} />
					</label>
				))}
			</div>
			<p className={styles.note}>{choices.find((each) => each.face === value)?.label}</p>
		</fieldset>
	);
}

function Fields({
	draft,
	disabled,
	face,
	onFace,
	onChange,
}: {
	readonly face: number;
	readonly onFace: (face: number) => void;
	readonly draft: Draft;
	readonly disabled: boolean;
	readonly onChange: (draft: Draft) => void;
}) {
	const { t } = useMessages(messages);
	const set = (key: keyof Member) => (value: string) => onChange({ ...draft, [key]: value });
	return (
		<>
			<Field.Root>
				<Field.Label>{t("handle")}</Field.Label>
				<Input data-slack-field="handle" disabled={disabled} onValueChange={set("handle")} value={draft.handle} />
				<Field.Description>{t("handleHint")}</Field.Description>
			</Field.Root>
			<FacePicker disabled={disabled} handle={draft.handle.trim().replace(/^@/, "")} onPick={onFace} value={face} />
			<Field.Root>
				<Field.Label>{t("role")}</Field.Label>
				<Input data-slack-field="role" disabled={disabled} onValueChange={set("role")} value={draft.role} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("instructions")}</Field.Label>
				<TextArea disabled={disabled} onValueChange={set("instructions")} rows={5} value={draft.instructions} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("skills")}</Field.Label>
				<TextArea disabled={disabled} onValueChange={set("skills")} rows={3} value={draft.skills} />
				<Field.Description>{t("skillsHint")}</Field.Description>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("files")}</Field.Label>
				<TextArea disabled={disabled} onValueChange={set("files")} rows={3} value={draft.files} />
				<Field.Description>{t("filesHint")}</Field.Description>
			</Field.Root>
		</>
	);
}

/** The make form: a handle is all it needs. */
export function MemberMake({ onState, blocked, prefill }: MakeProps<Member & { face?: number }>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(() => draftOf(prefill ?? {}));
	const [face, setFace] = useState(0);
	const value = useMemo(() => ({ ...memberOf(draft), face }), [draft, face]);
	useMakeState(
		onState,
		() =>
			HANDLE.test(value.handle)
				? { kind: "ready", input: value, name: value.handle }
				: { kind: "missing", line: t("badHandle") },
		[value, t],
	);
	return (
		<Stack className={styles.fields} gap="medium">
			<Fields disabled={blocked} draft={draft} face={face} onChange={setDraft} onFace={setFace} />
		</Stack>
	);
}

/** The settings form: the stored values, saved together. */
export function MemberSettings({ held, readOnly }: ThingSettingsProps<typeof MemberKind>) {
	const read = held.can.read;
	const handle = useWatch(read?.handle);
	const role = useWatch(read?.role);
	const instructions = useWatch(read?.instructions);
	const skills = useWatch(read?.skills);
	const files = useWatch(read?.files);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(edit);
	const { t } = useMessages(messages);
	const [typed, setTyped] = useState<Draft>();
	const [picked, setPicked] = useState<number>();
	const tone = useContext(Tones).get(handle ?? "");
	const now = isFace(tone) ? tone : 0;
	if (handle === undefined || role === undefined || instructions === undefined) return <Text>{t("loading")}</Text>;
	if (skills === undefined || files === undefined) return <Text>{t("loading")}</Text>;
	const draft = typed ?? draftOf({ handle, role, instructions, skills: [...skills], files: [...files] });
	const value = memberOf(draft);
	return (
		<Stack className={styles.fields} gap="medium">
			<Fields
				disabled={edit === undefined}
				draft={draft}
				face={picked ?? now}
				onChange={setTyped}
				onFace={setPicked}
			/>
			{edit === undefined ? null : (
				<div className={styles.formEnd}>
					<Button
						disabled={(typed === undefined && (picked ?? now) === now) || !HANDLE.test(value.handle)}
						onClick={() =>
							action.run(async (ctx) => {
								if (typed !== undefined) await edit.set(value, ctx);
								if (picked !== undefined && picked !== now) await edit.setFace({ face: picked }, ctx);
								setTyped(undefined);
								setPicked(undefined);
							})
						}
						pending={action.pending}
					>
						{t("save")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
