import type { ForgeSignInView } from "@shared/forges";
import type { DeviceSignIns } from "@shared/signIns";
import type { DeviceForgeRow } from "./DeviceForgeRows";

/**
 * The computers in Settings' sign-in lists, the home's own work service
 * (`DeviceSignIns.homeWork`) first, since it is drawn inside the home's
 * section right under the home's own rows; the rest keep their order.
 */
export function homeWorkFirst<T extends Pick<DeviceSignIns, "homeWork">>(
  devices: readonly T[],
): T[] {
  return [
    ...devices.filter((device) => device.homeWork),
    ...devices.filter((device) => !device.homeWork),
  ];
}

/**
 * The rows Integrations draws for the computers: a row of the home's own work
 * service is left out when the home is signed in to the same host as the same
 * account and both sign-ins are healthy, so that Mac shows one row for it. A
 * row that differs, or that asks for a sign-in, stays, since only it acts there.
 */
export function withoutHomeWorkTwins(
  rows: readonly DeviceForgeRow[],
  home: readonly Pick<ForgeSignInView, "host" | "login" | "state">[],
): DeviceForgeRow[] {
  return rows.filter((row) => {
    if (!row.homeWork || row.signIn?.state !== "ok" || !row.signIn.login) return true;
    const login = row.signIn.login.toLowerCase();
    return !home.some(
      (own) => own.host === row.host && own.state === "ok" && own.login?.toLowerCase() === login,
    );
  });
}
