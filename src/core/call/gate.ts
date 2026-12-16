import { isAlphaVersion } from "@shared/semver";

/**
 * Whether this build offers calls (docs/live-voice.md, "Where calls are
 * offered"): alpha and development builds until the captain makes calls
 * public. It reads the running build's own version, never the update channel
 * it follows, as Observe's gate does.
 */
export function callsOffered(build: { packaged: boolean; version: string }): boolean {
  return !build.packaged || isAlphaVersion(build.version);
}
