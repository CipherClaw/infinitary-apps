import type { DeviceSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerForgeRowView, deviceForgeRows } from "./DeviceForgeRows";
import { homeWorkFirst, withoutHomeWorkTwins } from "./homeWorkParts";

/**
 * Settings -> Integrations, for each computer that
 * runs work (design skill components/devices/SignInOnAMac, "GitHub on
 * another device"): a row per computer and host, its words, and the code to
 * read in the aside under it.
 */

const GITHUB = { host: "github.com", name: "GitHub" };

function computer(over: Partial<DeviceSignIns> & Pick<DeviceSignIns, "deviceId">): DeviceSignIns {
  return {
    name: "Mac mini",
    onThisMac: false,
    reach: "in-reach",
    signIns: { providers: [], accounts: [], quota: null, forges: { signIns: [], hosts: [GITHUB] } },
    ...over,
  };
}

describe("a computer's own GitHub row", () => {
  it("reads 'GitHub · login' over where it runs and what it does, in its health's tone", () => {
    const signedIn = (state: "ok" | "needs_reauth" | "unavailable") =>
      deviceForgeRows([
        computer({
          deviceId: "builder",
          name: "This Mac",
          user: "builder",
          onThisMac: true,
          signIns: {
            providers: [],
            accounts: [],
            quota: null,
            forges: {
              signIns: [{ host: "github.com", name: "GitHub", login: "octo", state, since: 1 }],
              hosts: [GITHUB],
            },
          },
        }),
      ])[0];
    const ok = signedIn("ok");
    expect(ok && computerForgeRowView(ok)).toEqual({
      tone: "ok",
      label: "signed in",
      title: "GitHub · octo",
      line: "Running as Builder · clones and pushes its own work",
      reauth: false,
    });
    const refused = signedIn("needs_reauth");
    expect(refused && computerForgeRowView(refused)).toMatchObject({
      tone: "danger",
      reauth: true,
    });
    const away = signedIn("unavailable");
    expect(away && computerForgeRowView(away)).toMatchObject({
      tone: "ring",
      label: "signed in · could not reach GitHub",
    });
  });

  it("says a computer is out of reach, and draws nothing for one that never said its hosts", () => {
    const rows = deviceForgeRows([
      computer({ deviceId: "mini", reach: "out-of-reach" }),
      computer({ deviceId: "older", signIns: { providers: [], accounts: [], quota: null } }),
      computer({ deviceId: "silent", signIns: null }),
    ]);
    expect(rows.map((row) => row.deviceId)).toEqual(["mini"]);
    expect(rows[0] && computerForgeRowView(rows[0]).line).toBe(
      "not signed in to GitHub · out of reach",
    );
  });

  it("says a computer whose connection is being made is connecting", () => {
    const [row] = deviceForgeRows([computer({ deviceId: "mini", reach: "connecting" })]);
    expect(row && computerForgeRowView(row).line).toBe("not signed in to GitHub · connecting");
  });

  // docs/devices.md, "Restarting": its sign-ins name a restart as one.
  it("says a computer whose restart the home follows is restarting", () => {
    const [row] = deviceForgeRows([
      computer({ deviceId: "mini", reach: "out-of-reach", updating: true, restarting: true }),
    ]);
    expect(row && computerForgeRowView(row).line).toBe("not signed in to GitHub · restarting");
  });
});

// INF-13018, fix 1: after the captain moved the first mate onto the Mac mini, Integrations listed
// GitHub three times, one row being the Mac's own work service signed in as the same account.
describe("the home's own work service in Integrations", () => {
  const signedIn = (deviceId: string, login: string, homeWork: boolean) =>
    computer({
      deviceId,
      ...(homeWork ? { homeWork: true as const } : {}),
      signIns: {
        providers: [],
        accounts: [],
        quota: null,
        forges: {
          signIns: [{ host: "github.com", name: "GitHub", login, state: "ok", since: 1 }],
          hosts: [GITHUB],
        },
      },
    });
  const home = [{ host: "github.com", login: "kunchenguid", state: "ok" as const }];

  it("folds its row into the home's when both are signed in as the same account", () => {
    const rows = deviceForgeRows(
      homeWorkFirst([
        signedIn("macbook", "kunchenguid", false),
        signedIn("mini", "KunChenGuid", true),
      ]),
    );
    expect(withoutHomeWorkTwins(rows, home).map((row) => row.deviceId)).toEqual(["macbook"]);
  });

  it("keeps its row, first and saying which work it serves, when the account differs", () => {
    const rows = withoutHomeWorkTwins(
      deviceForgeRows(
        homeWorkFirst([signedIn("macbook", "kunchenguid", false), signedIn("mini", "octo", true)]),
      ),
      home,
    );
    expect(rows.map((row) => row.deviceId)).toEqual(["mini", "macbook"]);
    expect(rows[0] && computerForgeRowView(rows[0]).line).toBe(
      "Mac mini · for the work it runs apart from the first mate",
    );
  });

  it("keeps its row while it asks to sign in again, or is not signed in", () => {
    const reauth = computer({
      deviceId: "mini",
      homeWork: true,
      signIns: {
        providers: [],
        accounts: [],
        quota: null,
        forges: {
          signIns: [
            {
              host: "github.com",
              name: "GitHub",
              login: "kunchenguid",
              state: "needs_reauth",
              since: 1,
            },
          ],
          hosts: [GITHUB],
        },
      },
    });
    expect(withoutHomeWorkTwins(deviceForgeRows([reauth]), home)).toHaveLength(1);
    const [none] = withoutHomeWorkTwins(
      deviceForgeRows([computer({ deviceId: "mini", homeWork: true })]),
      home,
    );
    expect(none && computerForgeRowView(none).line).toBe(
      "not signed in to GitHub · for the work it runs apart from the first mate",
    );
  });
});
