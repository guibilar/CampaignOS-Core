import type { Plugin } from "@campaignos/plugin-sdk";
import { lanternPlugin } from "@campaignos/lantern-plugin";

// Static list of built-in plugins (see README: dynamic loading is out of
// scope until a compiler exists).
export const KNOWN_PLUGINS: Plugin[] = [lanternPlugin];
