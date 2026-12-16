import { describe, expect, it } from "vitest";
import {
  accountOf,
  createWindowsFreshAuthentication,
  HELLO_AVAILABILITY,
  parameterizedIid,
  type WindowsAuthenticationApi,
} from "./windowsFreshAuthentication";

// Intent: the captain's answers on INF-4260: "Add Secrets on Windows first"
// and Take over confirmed "with Windows Hello on that PC, or your Windows
// password when Hello is off". A dismissed Hello approves nothing and never
// falls back to the password (docs/secrets.md, "Trusted approvals").
// Outside report #1491: a PC whose account has an empty password, with Hello
// not set up, offered Allows no press could carry out, since Windows refuses an
// empty password. Such a PC answers that it cannot confirm.

/** Windows' errors for a sign-in with no password typed, as a Windows Server 2025 machine answered. */
const WRONG_PASSWORD = 1326;
const EMPTY_PASSWORD_REFUSED = 1327;

const CANNOT_ASK_HELLO = [
  HELLO_AVAILABILITY.notConfiguredForUser,
  HELLO_AVAILABILITY.disabledByPolicy,
  HELLO_AVAILABILITY.deviceNotPresent,
  undefined,
];

function windows(answers: {
  availability: number | undefined;
  hello?: number | "unstarted";
  password?: boolean;
  /** What a sign-in with no password typed answers; the account has a password unless named. */
  signIn?: number;
  /** A domain's account, which this PC does not keep. */
  domain?: boolean;
}) {
  const asked: string[] = [];
  let passwordSet = 1_000_000;
  let signIn = answers.signIn ?? WRONG_PASSWORD;
  let signIns = 0;
  const api: WindowsAuthenticationApi = {
    helloAvailability: async () => answers.availability,
    helloVerify: async (reason, window) => {
      asked.push(`hello:${reason}:${window ? "window" : "alone"}`);
      return answers.hello ?? -1;
    },
    passwordConfirm: async (reason) => {
      asked.push(`password:${reason}`);
      return answers.password ?? false;
    },
    localAccount: async () =>
      answers.domain ? undefined : { passwordSet, failedSignIns: 0, lockedAfter: 10 },
    signInWithoutPassword: async () => {
      signIns += 1;
      return signIn;
    },
  };
  return {
    api,
    asked,
    signIns: () => signIns,
    changePassword: (next: number) => {
      passwordSet += 60_000;
      signIn = next;
    },
  };
}

const VERIFIED = 0;
const CANCELED = 6;
const window = () => Buffer.alloc(8, 1);

describe("Windows fresh authentication", () => {
  it("confirms with Windows Hello, in the app's window, when Hello is set up", async () => {
    const { api, asked } = windows({ availability: HELLO_AVAILABILITY.available, hello: VERIFIED });
    const confirm = createWindowsFreshAuthentication({ window }, api);
    expect(await confirm?.available()).toBe(true);
    expect(await confirm?.confirm("Allow Deploy key")).toBe(true);
    expect(asked).toEqual(["hello:Allow Deploy key:window"]);
  });

  it("never falls back to the password after a dismissed Hello", async () => {
    const { api, asked } = windows({
      availability: HELLO_AVAILABILITY.available,
      hello: CANCELED,
      password: true,
    });
    expect(await createWindowsFreshAuthentication({}, api)?.confirm("Allow")).toBe(false);
    expect(asked).toEqual(["hello:Allow:alone"]);
  });

  it.each(CANNOT_ASK_HELLO)(
    "asks for the Windows password where Hello answers %s",
    async (availability) => {
      const { api, asked } = windows({ availability, password: true });
      const authentication = createWindowsFreshAuthentication({}, api);
      expect(await authentication?.available()).toBe(true);
      expect(await authentication?.confirm("Allow")).toBe(true);
      expect(asked).toEqual(["password:Allow"]);
      const refused = windows({ availability, password: false });
      expect(await createWindowsFreshAuthentication({}, refused.api)?.confirm("Allow")).toBe(false);
    },
  );

  it.each(CANNOT_ASK_HELLO)(
    "cannot confirm an account with an empty password where Hello answers %s",
    async (availability) => {
      // Windows lets the empty password in (0) only where its policy on them was turned off.
      for (const signIn of [EMPTY_PASSWORD_REFUSED, 0]) {
        const { api } = windows({ availability, signIn });
        const authentication = createWindowsFreshAuthentication({}, api);
        expect(await authentication?.available()).toBe(false);
        expect(await authentication?.lacksPassword?.()).toBe(true);
      }
    },
  );

  it.each([HELLO_AVAILABILITY.available, HELLO_AVAILABILITY.deviceBusy])(
    "can confirm with Hello answering %s, without trying the password",
    async (availability) => {
      const { api, signIns } = windows({ availability, signIn: EMPTY_PASSWORD_REFUSED });
      expect(await createWindowsFreshAuthentication({}, api)?.available()).toBe(true);
      expect(signIns()).toBe(0);
    },
  );

  it("can confirm once the person sets a password, and tries each password once however often it is asked", async () => {
    const { api, signIns, changePassword } = windows({
      availability: HELLO_AVAILABILITY.notConfiguredForUser,
      signIn: EMPTY_PASSWORD_REFUSED,
    });
    // Secrets, a copy's lock and a reset each make their own over the PC's one set of bindings.
    const owners = [1, 2, 3].map(() => createWindowsFreshAuthentication({}, api));
    const read = () => Promise.all(owners.map((owner) => owner?.available()));
    expect([...(await read()), ...(await read())]).toEqual(Array(6).fill(false));
    expect(signIns()).toBe(1);
    changePassword(WRONG_PASSWORD);
    expect([...(await read()), ...(await read())]).toEqual(Array(6).fill(true));
    expect(signIns()).toBe(2);
  });

  it("never tries a password on an account this PC does not keep, and counts it as able", async () => {
    const { api, signIns } = windows({
      availability: HELLO_AVAILABILITY.notConfiguredForUser,
      domain: true,
    });
    expect(await createWindowsFreshAuthentication({}, api)?.available()).toBe(true);
    expect(signIns()).toBe(0);
  });

  it("asks for the password when Windows could not show Hello at all, and refuses while it is busy", async () => {
    const unstarted = windows({
      availability: HELLO_AVAILABILITY.available,
      hello: "unstarted",
      password: true,
    });
    expect(await createWindowsFreshAuthentication({}, unstarted.api)?.confirm("Allow")).toBe(true);
    expect(unstarted.asked).toEqual(["hello:Allow:alone", "password:Allow"]);

    const busy = windows({ availability: HELLO_AVAILABILITY.deviceBusy, password: true });
    expect(await createWindowsFreshAuthentication({}, busy.api)?.confirm("Allow")).toBe(false);
    expect(busy.asked).toEqual([]);
  });

  it("asks one confirmation at a time, and a failed one still lets the next ask", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const api: WindowsAuthenticationApi = {
      ...windows({ availability: HELLO_AVAILABILITY.available }).api,
      helloVerify: async (reason) => {
        order.push(`start:${reason}`);
        if (reason === "first") await new Promise<void>((resolve) => (release = resolve));
        if (reason === "second") throw new Error("Hello went away");
        order.push(`end:${reason}`);
        return VERIFIED;
      },
    };
    const confirm = createWindowsFreshAuthentication({}, api);
    const first = confirm?.confirm("first");
    const second = confirm?.confirm("second");
    const third = confirm?.confirm("third");
    while (order.length === 0) await new Promise((resolve) => setImmediate(resolve));
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(await third).toBe(true);
    expect(order).toEqual(["start:first", "end:first", "start:second", "start:third", "end:third"]);
  });
});

describe("the Windows Runtime ids", () => {
  it("derives a parameterized interface's id as Windows does", () => {
    // IAsyncOperation<bool>, as windows.foundation.h publishes it.
    expect(parameterizedIid("pinterface({9fc2b0bb-e446-44e2-aa61-9cab8f636af2};b1)")).toBe(
      "cdb5efb3-5788-509d-9be1-71ccb8a3362a",
    );
  });
});

describe("accountOf", () => {
  it("splits the name Windows' dialog answers into the account LogonUserW takes", () => {
    expect(accountOf("MicrosoftAccount\\sam@example.com", "")).toEqual([
      "sam@example.com",
      "MicrosoftAccount",
    ]);
    expect(accountOf("DESKTOP-4F2\\sam", "")).toEqual(["sam", "DESKTOP-4F2"]);
    expect(accountOf("sam@corp.example", "")).toEqual(["sam@corp.example", null]);
    expect(accountOf("sam", "")).toEqual(["sam", "."]);
    expect(accountOf("sam", "CORP")).toEqual(["sam", "CORP"]);
  });
});
