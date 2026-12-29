// A message's words. An agent's answer is Markdown; what a person typed stays as typed, but for fenced code, tables,
// inline code and links. Both are drawn by Pi Roam's own Markdown, which shows raw HTML as text; no picture is loaded
// and every link says where it goes.
import {
	imageLinks,
	Markdown,
	type MarkdownComponents,
	type MarkdownImageProps,
	type MarkdownLinkProps,
	markdownComponents,
} from "@earendil-works/elanor-markdown/react";
import type { ReactNode } from "react";
import styles from "./app.module.css";
import { blocksOf, hostOf, literalTags } from "./text.ts";

export const LINK = /https?:\/\/[^\s`<>]+[^\s`<>.,;:!?)\]}'"]/g;

const flat = (node: ReactNode): string =>
	typeof node === "string" ? node : Array.isArray(node) ? node.map(flat).join("") : "";

const ElanorLink = markdownComponents.link;

/** A link whose words don't already name where it goes says so: `words (host)`. */
function Honest(props: MarkdownLinkProps) {
	if (props.target.kind !== "web") return <>{props.children}</>;
	const host = hostOf(props.target.href);
	const words = flat(props.children);
	const named = words === props.target.href || host === "";
	return (
		<>
			<ElanorLink {...props} />
			{named ? null : (
				<span className={styles.host} data-slack-host={host}>
					{" "}
					({host})
				</span>
			)}
		</>
	);
}

/** A picture is never loaded: it is a link, which says where it goes like any other. */
function Picture({ src, alt, inLink }: MarkdownImageProps) {
	const name = alt === "" ? src : alt;
	const host = hostOf(src);
	if (inLink) return <>{name}</>;
	return (
		<>
			<a href={src} rel="noreferrer noopener" target="_blank">
				{name}
			</a>
			{name === src || host === "" ? null : (
				<span className={styles.host} data-slack-host={host}>
					{" "}
					({host})
				</span>
			)}
		</>
	);
}

const COMPONENTS: Partial<MarkdownComponents> = {
	...imageLinks,
	image: Picture,
	link: Honest,
	// No mention or file reference in an answer acts: they are words.
	mention: ({ name }) => `@${name}`,
	fileReference: ({ place, path }) => `@${place}:${path}`,
};

function Marked({ text }: { readonly text: string }) {
	return (
		<div className={styles.markdown} data-slack-markdown="">
			<Markdown breaks components={COMPONENTS} text={literalTags(text)} />
		</div>
	);
}

function inline(text: string): ReactNode[] {
	return text.split(/(`[^`\n]+`|https?:\/\/[^\s`<>]+[^\s`<>.,;:!?)\]}'"])/).map((part, at) => {
		const key = `${at}:${part}`;
		if (at % 2 === 0) return part;
		if (part.startsWith("`")) return <code key={key}>{part.slice(1, -1)}</code>;
		return (
			<a href={part} key={key} rel="noreferrer noopener" target="_blank">
				{part}
			</a>
		);
	});
}

export function Body({ text, agent = false }: { readonly text: string; readonly agent?: boolean }) {
	if (agent) return <Marked text={text} />;
	return (
		<div className={styles.text}>
			{blocksOf(text).map((block, at) => {
				const key = `${at}:${block.text}`;
				return block.kind === "marked" ? (
					<Marked key={key} text={block.text} />
				) : (
					<span key={key}>{inline(block.text)}</span>
				);
			})}
		</div>
	);
}
