import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { CONNECTORS, Connectors } from "./connectors.ts";

export default defineFacet((host) => {
	contribute(host, plugin("isagi.environments-probes").id("connectors"), (self) => {
		self.contribute(Connectors, CONNECTORS);
	});
});
