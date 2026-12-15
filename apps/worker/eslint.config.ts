import { appDbBoundaryConfig, defineConfig, getConfig } from "@repo/eslint-config";

import type { Config } from "@repo/eslint-config";

const config = getConfig(import.meta.url);

export default defineConfig([config, appDbBoundaryConfig]) as Config;
