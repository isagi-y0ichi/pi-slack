// Files attached to channel messages and notes: the bytes go over the plugin's HTTP routes, at signed addresses.
import { arr, EpochMs, int, method, obj, opt, PersonId, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { slackPlugin } from "./plugin.ts";

/** The most bytes of one file, and the most files of one message or note. */
export const FILE_MAX = 10 * 1024 * 1024;
export const FILES_MAX = 5;

export const FileIds = arr(str({ min: 1, max: 60 }), { max: FILES_MAX });

/** A sent file: `message` is the message or note that holds it, `mime` is read from its bytes. */
export const FileInfo = obj({ id: str(), message: str(), name: str(), size: int(), mime: str(), at: EpochMs });
export type FileInfo = Static<typeof FileInfo>;

/** `scope`: a channel's id, or `notes` for the caller's own. */
const Scope = str({ min: 1, max: 100 });

export const SlackFiles = slackPlugin.remote("files", {
	version: 1,
	params: { person: PersonId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** A place for one file, and the address to `PUT` its bytes at. */
		start: method(
			obj({ scope: Scope, name: str({ max: 1000 }), size: int({ min: 0 }), log: opt(str()) }),
			obj({ id: str(), url: str() }),
		),
		list: method(obj({ scope: Scope }), arr(FileInfo)),
		/** An address that serves the file, good for an hour. */
		link: method(obj({ scope: Scope, id: str() }), obj({ url: str() })),
		/** Takes back a file not yet sent. */
		drop: method(obj({ scope: Scope, id: str() })),
	},
});
