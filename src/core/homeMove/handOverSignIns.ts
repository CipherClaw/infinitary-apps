import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { HandOverJournal } from "./handOverJournal";

/**
 * The sign-ins a computer's work service hands to the first mate arriving on
 * the same computer (docs/devices.md, "The work already there"). Both sides
 * keep them in the same formats, written by the same writers
 * (`AccountVault`, `ForgeSignIns`, `WebSignIns`), so a sign-in moves as its
 * folder, and no sign-in's contents are ever read: only the account
 * registry's rows, which hold none.
 */

/** The account registry's file, as `AccountVault` keeps it. */
export const REGISTRY_FILE = "registry.json";

type Row = { id: string; providerId: string; login?: string; [key: string]: unknown };
type Registry = {
  version: number;
  accounts: Row[];
  pins: Record<string, string>;
  oneActiveMigrated?: string[];
  [key: string]: unknown;
};

export type SignInsHandedOver = {
  /** Each account the service held, by its id there, and the id it has in the first mate's store. */
  accounts: Record<string, string>;
  /** Hosts whose sign-in moved over. */
  forges: string[];
  /** Hosts both held, where the first mate's sign-in was kept. */
  forgesKept: string[];
  /** Kept browser profiles that moved over, by folder name. */
  profiles: string[];
  /** Signed-in sites whose records moved over. */
  sites: string[];
};

/**
 * Reads a registry, or none when the file is not there. A registry that is
 * there but does not read refuses the hand-over: the vault would read it as
 * unreadable, never as empty, and nothing may be merged over it.
 */
export function readRegistry(dir: string): Registry | null {
  const file = join(dir, REGISTRY_FILE);
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Registry>;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.accounts))
    throw new Error(`The account list in ${dir} could not be read.`);
  for (const row of raw.accounts)
    if (!row || typeof row.id !== "string" || typeof row.providerId !== "string")
      throw new Error(`The account list in ${dir} could not be read.`);
  return {
    ...raw,
    version: typeof raw.version === "number" ? raw.version : 1,
    accounts: raw.accounts,
    pins: raw.pins && typeof raw.pins === "object" ? raw.pins : {},
  };
}

/**
 * Where the first mate's store already holds the same account: the same
 * provider and the same login, as each store last read it. A row with no
 * login is never the same as another, so both are kept.
 */
function sameAccount(rows: readonly Row[], row: Row): Row | undefined {
  if (typeof row.login !== "string" || !row.login) return undefined;
  return rows.find(
    (each) =>
      each.providerId === row.providerId &&
      typeof each.login === "string" &&
      each.login === row.login,
  );
}

function folders(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory());
  } catch {
    return [];
  }
}

function files(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile());
  } catch {
    return [];
  }
}

/**
 * Moves the service's accounts into the first mate's store: each account's
 * folder keeps its id, so its Claude folder and saved-password item still
 * match; where both stores hold the same login, the first mate's row is
 * kept and the service's id is answered as it. A provider the first mate
 * pins nothing for takes the service's pin.
 */
export function handOverAccounts(
  workAccounts: string,
  ownAccounts: string,
  journal: HandOverJournal,
): Record<string, string> {
  const theirs = readRegistry(workAccounts);
  if (!theirs) return {};
  const own = readRegistry(ownAccounts) ?? { version: 1, accounts: [], pins: {} };
  const ids: Record<string, string> = {};
  const merged: Registry = { ...own, accounts: [...own.accounts], pins: { ...own.pins } };
  for (const row of theirs.accounts) {
    const same = sameAccount(own.accounts, row) ?? own.accounts.find((each) => each.id === row.id);
    if (same) {
      ids[row.id] = same.id;
      continue;
    }
    const from = join(workAccounts, row.providerId, row.id);
    if (existsSync(from)) journal.rename(from, join(ownAccounts, row.providerId, row.id));
    merged.accounts.push(row);
    ids[row.id] = row.id;
  }
  for (const [provider, id] of Object.entries(theirs.pins)) {
    const kept = ids[id];
    if (kept && merged.pins[provider] === undefined) merged.pins[provider] = kept;
  }
  if (theirs.oneActiveMigrated?.length)
    merged.oneActiveMigrated = [
      ...new Set([...(own.oneActiveMigrated ?? []), ...theirs.oneActiveMigrated]),
    ];
  if (theirs.accounts.length)
    journal.write(join(ownAccounts, REGISTRY_FILE), `${JSON.stringify(merged, null, 2)}\n`);
  return ids;
}

/**
 * Moves each host's sign-in where projects live that the first mate holds
 * none for; where both hold one, the first mate's stays and the service's
 * goes aside with the rest of its folder.
 */
export function handOverForges(
  workForges: string,
  ownForges: string,
  journal: HandOverJournal,
): { moved: string[]; kept: string[] } {
  const moved: string[] = [];
  const kept: string[] = [];
  for (const host of folders(workForges)) {
    const to = join(ownForges, host);
    if (existsSync(to)) {
      kept.push(host);
      continue;
    }
    journal.rename(join(workForges, host), to);
    moved.push(host);
  }
  return { moved, kept };
}

/** A kept browser profile's folder: the built-in engine's partition, or an installed browser's. */
const KEPT_PROFILES = /^task-browser-[a-z0-9-]+-kept$/;
// i18n-exempt: a folder name of Chromium's
const KEPT_PARTITION_FOLDER = join("Partitions", "task-browser-kept");

/**
 * Moves the service's kept browser profiles that the first mate lacks, and
 * then the records of the sites signed in there: a site's sign-in lives in
 * its profile, so a record moves only when a profile moved with it, and
 * never over one the first mate holds already.
 */
export function handOverWebSignIns(
  workChromium: string,
  workSites: string,
  ownData: string,
  journal: HandOverJournal,
): { profiles: string[]; sites: string[] } {
  const profiles: string[] = [];
  const candidates = [
    KEPT_PARTITION_FOLDER,
    ...folders(workChromium).filter((name) => KEPT_PROFILES.test(name)),
  ];
  for (const name of candidates) {
    const from = join(workChromium, name);
    const to = join(ownData, name);
    if (!existsSync(from) || existsSync(to)) continue;
    journal.rename(from, to);
    profiles.push(name);
  }
  const sites: string[] = [];
  if (!profiles.length) return { profiles, sites };
  const ownSites = join(ownData, "web-sign-ins");
  for (const name of files(workSites)) {
    const to = join(ownSites, name);
    if (existsSync(to)) continue;
    journal.rename(join(workSites, name), to);
    sites.push(name);
  }
  return { profiles, sites };
}
