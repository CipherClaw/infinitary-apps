import { describe, expect, it } from "vitest";
import type { WindowsAccountApi } from "./windowsAccount";
import {
  createWindowsFreshAuthentication,
  HELLO_AVAILABILITY,
  type WindowsAuthenticationApi,
} from "./windowsFreshAuthentication";

// Intent: outside report #1491 - a Windows PC that can be asked neither Hello
// nor a password, since the account has none, cannot confirm the person, and
// only such a PC says so. Telling takes a sign-in with no password typed, which
// Windows counts against an account that has one, so a check that only reads
// must never bring the person near being locked out (docs/secrets.md, "Trusted
// approvals").
//
// Checked over every order of up to five events on one PC, for every answer
// Hello gives and lockouts from none to ten failed sign-ins. The PC below keeps
// count as Windows Server 2025 did on a hosted machine: a wrong password counts
// one, the empty password where it is the right one counts none, and a right
// sign-in clears the count.

const EVENTS = ["read", "restart", "mistype", "sign-in", "set", "remove"] as const;
type Event = (typeof EVENTS)[number];
const LONGEST = 5;
const LOCKOUTS = [0, 1, 2, 3, 4, 5, 10];
const CAN_ASK_HELLO: (number | undefined)[] = [
  HELLO_AVAILABILITY.available,
  HELLO_AVAILABILITY.deviceBusy,
];
const HELLO: [string, number | undefined][] = [
  ...Object.entries(HELLO_AVAILABILITY),
  ["nothing", undefined],
];

/** One PC: what Windows holds of the account, and the app's starts on it. */
class Pc {
  private now = 50_000_000;
  private passwordSet = 1_000_000;
  private failed = 0;
  empty: boolean;
  /** Each count the app's own check left, where it added to it. */
  readonly counted: number[] = [];
  private app = this.start();

  constructor(
    private readonly hello: number | undefined,
    private readonly lockedAfter: number,
    empty: boolean,
  ) {
    this.empty = empty;
  }

  get locked(): boolean {
    return this.lockedAfter > 0 && this.failed >= this.lockedAfter;
  }

  /** Whether one more failed sign-in leaves half of what the PC allows. */
  get room(): boolean {
    return this.lockedAfter === 0 || this.failed + 1 <= this.lockedAfter / 2;
  }

  private start() {
    const account: WindowsAccountApi = {
      localAccount: async () => ({
        // Windows tells the password's age in whole seconds.
        passwordSet: this.now - Math.floor((this.now - this.passwordSet) / 1_000) * 1_000,
        failedSignIns: this.failed,
        lockedAfter: this.lockedAfter,
      }),
      signInWithoutPassword: async () => {
        if (this.locked) return 1909;
        if (this.empty) return 1327;
        this.failed += 1;
        this.counted.push(this.failed);
        return 1326;
      },
    };
    const api: WindowsAuthenticationApi = {
      ...account,
      helloAvailability: async () => this.hello,
      helloVerify: async () => "unstarted",
      passwordConfirm: async () => false,
    };
    return createWindowsFreshAuthentication({}, api);
  }

  available = async () => (await this.app?.available()) === true;

  async after(event: Event): Promise<void> {
    this.now += 10_300;
    if (event === "read") await this.available();
    else if (event === "restart") this.app = this.start();
    else if (event === "mistype") {
      if (!this.locked) this.failed += 1;
    } else if (event === "sign-in") {
      if (!this.locked) this.failed = 0;
    } else {
      this.empty = event === "remove";
      this.passwordSet = this.now;
    }
  }
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) return yield [];
  for (const first of orders(length - 1)) for (const next of EVENTS) yield [...first, next];
}

function* cases(hello: number | undefined) {
  // Every shorter order is the start of one of these.
  for (const lockedAfter of LOCKOUTS)
    for (const empty of [true, false])
      for (const order of orders(LONGEST))
        yield { pc: new Pc(hello, lockedAfter, empty), lockedAfter, empty, order };
}

// A test for each answer Hello gives keeps each within vitest's own limit.
describe.each(HELLO)("the check for an empty Windows password, Hello answering %s", (_, hello) => {
  const canAskHello = CAN_ASK_HELLO.includes(hello);

  it("never leaves less than half the failed sign-ins the PC allows", async () => {
    const broken: unknown[] = [];
    let counted = 0;
    for (const { pc, lockedAfter, ...one } of cases(hello)) {
      for (const event of one.order) await pc.after(event);
      counted += pc.counted.length;
      if (lockedAfter > 0 && pc.counted.some((count) => count > lockedAfter / 2))
        broken.push({ lockedAfter, ...one, counted: pc.counted });
    }
    expect(broken.slice(0, 3)).toEqual([]);
    // Orders that never tried a password would hold the rule without testing it.
    if (canAskHello) expect(counted).toBe(0);
    else expect(counted).toBeGreaterThan(1_000);
  });

  it("says a PC cannot confirm only where Hello cannot be asked and the password is empty, and always there while it may try", async () => {
    const broken: unknown[] = [];
    const answers = { able: 0, unable: 0 };
    for (const { pc, ...one } of cases(hello)) {
      for (const event of one.order) await pc.after(event);
      const { empty, room } = pc;
      const able = await pc.available();
      answers[able ? "able" : "unable"] += 1;
      const nothingToAsk = !canAskHello && empty;
      // Too many failed sign-ins leave the password unread, and the PC counts as able.
      if (able === nothingToAsk && (nothingToAsk ? room : true)) broken.push({ ...one, able });
    }
    expect(broken.slice(0, 3)).toEqual([]);
    expect(answers.able).toBeGreaterThan(1_000);
    if (!canAskHello) expect(answers.unable).toBeGreaterThan(1_000);
  });
});
