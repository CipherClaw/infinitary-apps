import { readFileSync, writeFileSync } from "node:fs";
import {
  putServedStarters,
  type SavedServedStarters,
  savedServedStartersSchema,
  servedStartersSchema,
} from "@shared/modelSlots";
import { STARTERS_URL } from "../update/updateChannels";
import { putServedCodexClientVersion } from "./piAccountLists";

/**
 * The served starter list (docs/model-lists.md, "The served starter list"):
 * a file beside the update feed that moves the starting levels for every
 * install without an app release (captain, INF-1904: "a starter list served
 * by us so defaults move for every install without a release").
 *
 * The last answer is kept in settings and put in force at start, so a start
 * with no network keeps it. The feed is asked again once a day. A 404 is the
 * feed's answer that it has no list, and the shipped map alone applies; a
 * failed request or a file that does not parse is no answer, so the last one
 * stays in force and the next pass asks again.
 *
 * The same file names the Codex client version Codex's model list is asked
 * as (`codexClientVersion`), so a new Codex model reaches every install
 * with no release too; the shipped version stays the floor.
 */

export const STARTERS_REFRESH_MS = 24 * 60 * 60 * 1000;

export type ServedStartersStore = {
  getServedStarters(): SavedServedStarters | null;
  setServedStarters(saved: SavedServedStarters): void;
};

/**
 * The last answer kept in a file of its own, for a computer that runs work,
 * which has no settings store. This store is the file's one writer; a file
 * that is missing or does not parse is no answer.
 */
export function servedStartersFile(path: string): ServedStartersStore {
  return {
    getServedStarters() {
      try {
        const parsed = savedServedStartersSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    setServedStarters(saved) {
      try {
        writeFileSync(path, JSON.stringify(saved), { mode: 0o600 });
      } catch {
        // Kept in force for this run all the same; the next start asks the feed again.
      }
    },
  };
}

export type ServedStartersOptions = {
  settings: ServedStartersStore;
  /** The served file; this build's own tap's by default. */
  url?: string;
  fetchImpl?: typeof fetch;
  now: () => number;
  /**
   * Whether the served starting levels go in force here. A computer that
   * runs work keeps no levels of its own, so it puts only the Codex client
   * version in force.
   */
  starters?: boolean;
};

export type ServedStartersReader = {
  /** Asks the feed when the last answer is a day old, or never came. */
  refresh(): Promise<void>;
};

export function createServedStarters(options: ServedStartersOptions): ServedStartersReader {
  const url = options.url ?? STARTERS_URL;
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const putsStarters = options.starters !== false;
  const inForce = (saved: SavedServedStarters | null) => {
    if (putsStarters) putServedStarters(saved?.starters ?? null);
    putServedCodexClientVersion(saved?.codexClientVersion);
  };
  inForce(options.settings.getServedStarters());
  let running: Promise<void> | null = null;

  const keep = (
    starters: SavedServedStarters["starters"],
    codexClientVersion: string | undefined,
  ) => {
    const saved: SavedServedStarters = {
      starters,
      checkedAt: options.now(),
      ...(codexClientVersion ? { codexClientVersion } : {}),
    };
    options.settings.setServedStarters(saved);
    inForce(saved);
  };

  const ask = async () => {
    let response: Response;
    try {
      response = await fetchImpl(url, { headers: { "User-Agent": "infinitary" } });
    } catch {
      return;
    }
    if (response.status === 404) {
      keep(null, undefined);
      return;
    }
    if (!response.ok) return;
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return;
    }
    const parsed = servedStartersSchema.safeParse(payload);
    if (parsed.success) keep(parsed.data.starters, parsed.data.codexClientVersion);
  };

  return {
    refresh() {
      const saved = options.settings.getServedStarters();
      if (saved && options.now() - saved.checkedAt < STARTERS_REFRESH_MS) return Promise.resolve();
      running ??= ask().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
