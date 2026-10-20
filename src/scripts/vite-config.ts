import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import type { InlineConfig } from "vite";
import { OUTDIR, SHELL_DIR, VITE_OUTDIR } from "./constants";
import { WRANGLER_CONFIG_PATH } from "./generate";

/**
 * Vite is configured here rather than in a vite.config.ts: the build and dev scripts already own
 * this app's toolchain, and a config file would be a second place to state the same facts.
 */
export function viteConfig(rootDir: string): InlineConfig {
  return {
    // The generated shell is the Vite root; the client entry it points at lives in src.
    root: `${rootDir}/${OUTDIR}/${SHELL_DIR}`,
    // Everything in src/static is copied to the output root untouched; index.html is not static,
    // since Vite rewrites it to inject the built script and style tags.
    publicDir: `${rootDir}/src/static`,
    plugins: [
      react(),
      cloudflare({
        configPath: `${rootDir}/${WRANGLER_CONFIG_PATH}`,
        // Local workerd state defaults to the Vite root, which is generated; keep it in one known
        // place under dist instead of appearing wherever the root happens to be.
        persistState: { path: `${rootDir}/${OUTDIR}/.wrangler` },
      }),
    ],
    // Pages are react-native components; on the web they render through react-native-web.
    resolve: { alias: { "react-native": "react-native-web" } },
    build: { emptyOutDir: true, outDir: `${rootDir}/${OUTDIR}/${VITE_OUTDIR}` },
    server: { fs: { allow: [rootDir] } },
  };
}
