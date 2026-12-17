import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ConfigEnv, UserConfig } from "vite";
import { describe, expect, test } from "vitest";
import { browserLibraries, windowLibraries } from "./browserLibraries.ts";
import { scratchDir } from "./scratchDirs.ts";

/**
 * INF-14704: a browser-layer run never reloads its page mid-test because Vite
 * bundles a library it had not bundled before. INF-14504's first run went
 * blank after a rebase brought the window's first import of
 * zustand/react/shallow into src/renderer/src/app/useCallFace.ts, and its
 * reproduction removed that one library from Vite's saved browser bundle.
 */

/** The libraries Vitest's browser plugin leaves out of the page's bundle, as its config gives them. */
const VITEST_EXCLUDES = ["vitest", "vitest/browser", "@vitest/utils", "@vitest/runner", "std-env"];
/** The ids Vitest's browser plugin and the React plugin ask Vite to bundle. */
const PLUGIN_INCLUDES = [
  "vitest > expect-type",
  "vitest > @vitest/snapshot > magic-string",
  "vitest > @vitest/expect > chai",
  "react",
  "react-dom",
  "react/jsx-dev-runtime",
  "react/jsx-runtime",
];
/** The ids in the browser project's saved bundle after INF-14504's runs (its `_metadata.json`). */
const SAVED_BUNDLE = [
  "expect-type",
  "htmlparser2",
  "qrcode-generator",
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-dev-runtime",
  "react/jsx-runtime",
  "vitest > @vitest/expect > chai",
  "vitest > @vitest/snapshot > magic-string",
  "vitest > expect-type",
  "zod",
  "zustand",
  "zustand/react/shallow",
];

/**
 * A project laid out as this one is, its import lines taken from the window's
 * own files: a browser test opens the window, whose entry loads the call face
 * hook and the phone code through the `@shared` alias.
 */
function windowProject(): { root: string; entry: string; alias: Record<string, string> } {
  const root = scratchDir("browser-libraries-");
  const files: Record<string, string> = {
    "tests/browser/call-face.test.tsx": [
      'import type { Card } from "@shared/cards";',
      'import { expect, test } from "vitest";',
      'import { page } from "vitest/browser";',
      'import { openWindow } from "./window";',
    ].join("\n"),
    "tests/browser/window.ts": 'export const openWindow = () => import("../../src/renderer/src/main");',
    "src/renderer/src/main.tsx": [
      'import { createRoot } from "react-dom/client";',
      'import tokens from "./design/tokens.css?raw";',
      'import "./app.css";',
      'export { useCallFace } from "./app/useCallFace";',
    ].join("\n"),
    "src/renderer/src/app/useCallFace.ts": [
      'import { useShallow } from "zustand/react/shallow";',
      'import { type ZodType } from "zod";',
      'import type { Parser } from "htmlparser2";',
      'import { phoneCode } from "@shared/phoneCode";',
    ].join("\n"),
    "src/shared/phoneCode.ts": 'import qrcode from "qrcode-generator";',
    "src/shared/cards.ts": 'import { z } from "zod";',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  for (const name of ["htmlparser2", "qrcode-generator", "react-dom", "zod", "zustand"])
    mkdirSync(join(root, "node_modules", name), { recursive: true });
  return {
    root,
    entry: join(root, "tests/browser/call-face.test.tsx"),
    alias: { "@shared": join(root, "src/shared") },
  };
}

describe("the libraries the browser project's page imports", () => {
  test("are each library a window module imports at run time, and none it imports only for types", async () => {
    const project = windowProject();
    expect(
      await windowLibraries({
        entries: [project.entry],
        alias: project.alias,
        exclude: VITEST_EXCLUDES,
        root: project.root,
      }),
    ).toEqual(["qrcode-generator", "react-dom/client", "zustand/react/shallow"]);
  });
});

describe("the browser project's saved bundle", () => {
  /** The config Vitest's browser plugin hands the page's Vite server, with a cache folder of its own. */
  function browserServerConfig(saved: readonly string[] | undefined): UserConfig {
    const project = windowProject();
    const cacheDir = join(project.root, "node_modules/.vite/vitest/browser");
    if (saved) {
      mkdirSync(join(cacheDir, "deps"), { recursive: true });
      const optimized = Object.fromEntries(saved.map((id) => [id, { src: "", file: "" }]));
      writeFileSync(
        join(cacheDir, "deps", "_metadata.json"),
        JSON.stringify({ hash: "a01b623c", configHash: "0320ebcf", optimized, chunks: {} }),
      );
    }
    return {
      root: project.root,
      cacheDir,
      resolve: { alias: project.alias },
      optimizeDeps: { entries: [project.entry], exclude: VITEST_EXCLUDES, include: PLUGIN_INCLUDES },
    };
  }

  function configured(config: UserConfig): Promise<UserConfig | undefined> {
    const plugin = browserLibraries();
    const hook = plugin.config as (
      config: UserConfig,
      env: ConfigEnv,
    ) => Promise<UserConfig | undefined>;
    const env: ConfigEnv = { command: "serve", mode: "test" };
    return hook(config, env);
  }

  test("is bundled again before the first test when it lacks a library the window imports", async () => {
    const lacking = SAVED_BUNDLE.filter((id) => id !== "zustand/react/shallow");
    const result = await configured(browserServerConfig(lacking));
    expect(result?.optimizeDeps?.include).toContain("zustand/react/shallow");
    expect(result?.optimizeDeps?.force).toBe(true);
  });

  test("is kept when it holds every library the window imports", async () => {
    const result = await configured(browserServerConfig(SAVED_BUNDLE));
    expect(result?.optimizeDeps?.force).toBeUndefined();
  });
});
