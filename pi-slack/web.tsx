// The plugin on the page: its kinds' titles and forms, the app and its Home tile.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	ForumIcon,
	GroupIcon,
	InboxIcon,
	requestForm,
	thingPage,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { SlackScreen } from "./app.tsx";
import { Channel, LogKind, MemberKind, SlackApp } from "./contract.ts";
import { ToolApproval } from "./contract-live.ts";
import { goPage } from "./go.tsx";
import { ApprovalForm } from "./live.tsx";
import { MemberMake, MemberSettings } from "./member-forms.tsx";
import { messages } from "./messages.ts";
import { slackPlugin } from "./plugin.ts";
import { slackRoute } from "./route.ts";
import { SlackTile } from "./tile.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, ToolApproval, ApprovalForm);
	workspacePage(self, Channel, { title: messages.message("channel"), icon: ForumIcon });
	thingPage(self, LogKind, { title: messages.message("logTitle"), icon: InboxIcon, views: [] });
	thingPage(self, MemberKind, {
		title: messages.message("memberTitle"),
		icon: GroupIcon,
		views: [],
		configuration: true,
		make: { component: MemberMake },
		settings: { component: MemberSettings },
	});
	appView(self, {
		id: SlackApp,
		title: messages.message("app"),
		icon: ForumIcon,
		route: slackRoute,
		component: SlackScreen,
	});
	goPage(self);
	homePart(self, { slot: "tile", part: slackPlugin.id("tile"), component: SlackTile });
	self.contribute(Translations, messages.translations);
});
