import koffi from "koffi";

/**
 * Whether this Windows user's password is empty (docs/secrets.md, "Trusted
 * approvals"). Only a sign-in with no password typed tells, and an account
 * that has a password counts that as a failed one, which locks the account
 * once there are enough. So Windows is asked once per password, and only
 * while that leaves half the failed sign-ins the PC allows.
 */

/** This user's account where this PC itself keeps it, with what Windows counts against it. */
export type LocalAccount = {
  /** When its password was last set, in milliseconds, right to about a second; 0 where it never was. */
  passwordSet: number;
  failedSignIns: number;
  /** How many failed sign-ins lock it; 0 where none do. */
  lockedAfter: number;
};

export type WindowsAccountApi = {
  /**
   * Undefined where Windows does not answer, and for a domain's or Microsoft
   * Entra's account: the lock that counts there is not this PC's to read.
   */
  localAccount(): Promise<LocalAccount | undefined>;
  /** Windows' error for signing this user in with no password typed, 0 where it let them in, -1 where it named none. */
  signInWithoutPassword(): Promise<number>;
};

/** ERROR_ACCOUNT_RESTRICTION: the password is the empty one, and Windows' policy on empty passwords refuses it. */
const ACCOUNT_RESTRICTION = 1327;

/** Windows tells a password's age in whole seconds, so two readings of one password differ a little. */
const SAME_PASSWORD_MS = 2_000;

const leavesHalf = ({ failedSignIns, lockedAfter }: LocalAccount) =>
  lockedAfter === 0 || (failedSignIns + 1) * 2 <= lockedAfter;

function emptyPasswordCheck(api: WindowsAccountApi): () => Promise<boolean> {
  let known: { passwordSet: number; empty: boolean } | undefined;
  const read = async () => {
    const account = await api.localAccount();
    if (!account) return false;
    if (known && Math.abs(known.passwordSet - account.passwordSet) <= SAME_PASSWORD_MS)
      return known.empty;
    if (!leavesHalf(account)) return false;
    // Kept before Windows answers: a sign-in it counted but that then failed here is not tried again.
    const asked = { passwordSet: account.passwordSet, empty: false };
    known = asked;
    const error = await api.signInWithoutPassword();
    asked.empty = error === 0 || error === ACCOUNT_RESTRICTION;
    return asked.empty;
  };
  let queue: Promise<unknown> = Promise.resolve();
  return () => {
    const turn = queue.then(read).catch(() => false);
    queue = turn;
    return turn;
  };
}

const checks = new WeakMap<WindowsAccountApi, () => Promise<boolean>>();

/** One check for each set of bindings, so Secrets, a copy's lock and a reset ask Windows once between them. */
export function passwordIsEmpty(api: WindowsAccountApi): Promise<boolean> {
  const check = checks.get(api) ?? emptyPasswordCheck(api);
  checks.set(api, check);
  return check();
}

export const LOGON32_LOGON_INTERACTIVE = 2;
export const LOGON32_PROVIDER_DEFAULT = 0;
/** CREDUI_MAX_USERNAME_LENGTH + 1, CREDUI_MAX_DOMAIN_TARGET_LENGTH + 1 */
export const NAME_CHARS = 514;
/** NameSamCompatible: `PLACE\user`, the place being this PC's own name for an account it keeps. */
const NAME_SAM_COMPATIBLE = 2;

export const bindLogonUser = () =>
  koffi
    .load("advapi32.dll")
    .func("LogonUserW", "bool", ["str16", "str16", "void *", "uint32", "uint32", "void *"]);

export function wide(buffer: Buffer): string {
  const text = buffer.toString("utf16le");
  const end = text.indexOf("\0");
  return end === -1 ? text : text.slice(0, end);
}

/** Throws off Windows. */
export function bindAccount(): WindowsAccountApi {
  const kernel = koffi.load("kernel32.dll");
  const netapi = koffi.load("netapi32.dll");
  const secur = koffi.load("secur32.dll");
  const outPointer = koffi.out(koffi.pointer(koffi.pointer("void")));
  const User = koffi.struct("InfinitaryUSER_INFO_2", {
    name: "void *",
    password: "void *",
    passwordAge: "uint32",
    priv: "uint32",
    homeDir: "void *",
    comment: "void *",
    flags: "uint32",
    scriptPath: "void *",
    authFlags: "uint32",
    fullName: "void *",
    userComment: "void *",
    parms: "void *",
    workstations: "void *",
    lastLogon: "uint32",
    lastLogoff: "uint32",
    acctExpires: "uint32",
    maxStorage: "uint32",
    unitsPerWeek: "uint32",
    logonHours: "void *",
    badPasswordCount: "uint32",
    numLogons: "uint32",
    logonServer: "void *",
    countryCode: "uint32",
    codePage: "uint32",
  });
  const Lockout = koffi.struct("InfinitaryUSER_MODALS_INFO_3", {
    duration: "uint32",
    observationWindow: "uint32",
    threshold: "uint32",
  });
  const userInfo = netapi.func("NetUserGetInfo", "uint32", [
    "str16",
    "str16",
    "uint32",
    outPointer,
  ]);
  const modals = netapi.func("NetUserModalsGet", "uint32", ["str16", "uint32", outPointer]);
  const freeInfo = netapi.func("NetApiBufferFree", "uint32", ["void *"]);
  const userName = secur.func("GetUserNameExW", "uint8", ["int", "void *", "void *"]);
  const computerName = kernel.func("GetComputerNameW", "bool", ["void *", "void *"]);
  const closeHandle = kernel.func("CloseHandle", "bool", ["uintptr_t"]);
  const lastError = kernel.func("GetLastError", "uint32", []);
  const logon = bindLogonUser();

  const named = (read: (text: Buffer, count: Buffer) => unknown): string => {
    const text = Buffer.alloc(NAME_CHARS * 2);
    const count = Buffer.alloc(4);
    count.writeUInt32LE(NAME_CHARS, 0);
    return read(text, count) ? wide(text) : "";
  };
  /** This user's name where this PC keeps the account. */
  const localName = (): string | undefined => {
    const [place, user] = named((text, count) => userName(NAME_SAM_COMPATIBLE, text, count)).split(
      "\\",
    );
    const here = named((text, count) => computerName(text, count));
    return place && place.toUpperCase() === here.toUpperCase() ? user : undefined;
  };
  /** Calls one of the account functions, which answer 0 and a structure the caller frees. */
  const read = <T>(
    fn: { async: (...args: unknown[]) => void },
    type: ReturnType<typeof koffi.struct>,
    ...args: unknown[]
  ) =>
    new Promise<T | undefined>((resolve, reject) => {
      const out: [unknown] = [null];
      fn.async(...args, out, (error: unknown, status: number) => {
        if (error) return reject(error);
        if (status !== 0 || out[0] == null) return resolve(undefined);
        const info = koffi.decode(out[0], type) as T;
        freeInfo(out[0]);
        resolve(info);
      });
    });

  return {
    localAccount: async () => {
      const name = localName();
      if (!name) return undefined;
      const [user, lockout] = await Promise.all([
        read<{ passwordAge: number; badPasswordCount: number }>(userInfo, User, null, name, 2),
        read<{ threshold: number }>(modals, Lockout, null, 3),
      ]);
      if (!user || !lockout) return undefined;
      return {
        // Windows tells an age of 0 for a password nobody ever set, as on an account made with none.
        passwordSet: user.passwordAge === 0 ? 0 : Date.now() - user.passwordAge * 1_000,
        failedSignIns: user.badPasswordCount,
        lockedAfter: lockout.threshold,
      };
    },
    signInWithoutPassword: () =>
      new Promise((resolve, reject) => {
        const name = localName();
        if (!name) return resolve(-1);
        const token = Buffer.alloc(8);
        logon.async(
          name,
          ".",
          Buffer.alloc(2),
          LOGON32_LOGON_INTERACTIVE,
          LOGON32_PROVIDER_DEFAULT,
          token,
          (failed: unknown, signedIn: boolean) => {
            // koffi holds the call's own error for this callback only, and any other call here replaces it.
            const error = lastError() as number;
            if (failed) return reject(failed);
            if (!signedIn) return resolve(error || -1);
            closeHandle(token.readBigUInt64LE(0));
            resolve(0);
          },
        );
      }),
  };
}
