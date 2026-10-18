// Config for `npm run video:studio`; render.mjs passes the same override to the bundler.
import { Config } from "@remotion/cli/config";
import { webpackOverride } from "./webpack";

Config.setEntryPoint("site/video/index.ts");
Config.overrideWebpackConfig(webpackOverride);
