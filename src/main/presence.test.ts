import type { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { macConsoleRegistry } from "../../tests/fixtures/macConsoleRegistry";

const ownSession = { uid: 501, onConsole: true, screenLocked: false };
const openConsole = macConsoleRegistry(false, ownSession);
const passwordlessScreen = macConsoleRegistry(false, { ...ownSession, screenLocked: true });
const lockedConsole = macConsoleRegistry(true, { ...ownSession, screenLocked: true });

const monitor = vi.hoisted(() => ({
  emitter: null as EventEmitter | null,
  idleSeconds: 0,
  /** The system notifications the app subscribed to, by name, as macOS would post them. */
  notices: new Map<string, () => void>(),
}));
const ioreg = vi.hoisted(() => ({
  exec: vi.fn<
    (
      file: string,
      args: string[],
      options: unknown,
      done: (error: Error | null, out: string) => void,
    ) => void
  >(),
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const emitter = new EventEmitter();
  monitor.emitter = emitter;
  const subscribe = (name: string, heard: () => void) => {
    monitor.notices.set(name, heard);
    return monitor.notices.size;
  };
  return {
    powerMonitor: Object.assign(emitter, {
      getSystemIdleState: () => "idle",
      getSystemIdleTime: () => monitor.idleSeconds,
    }),
    systemPreferences: {
      subscribeWorkspaceNotification: subscribe,
      subscribeNotification: subscribe,
    },
  };
});
vi.mock("node:child_process", () => ({ execFile: ioreg.exec }));
vi.mock("../core/hostEnv", () => ({ hostEnv: () => ({}) }));
vi.mock("../core/platform", () => ({ hostPlatform: () => "darwin" }));
vi.mock("./windowsDisplay", () => ({ watchWindowsDisplay: () => () => undefined }));

async function start() {
  vi.resetModules();
  monitor.emitter?.removeAllListeners();
  monitor.notices.clear();
  monitor.idleSeconds = 0;
  ioreg.exec.mockClear();
  vi.spyOn(process, "getuid").mockReturnValue(ownSession.uid);
  const { choosePresenceReading, presenceWatch } = await import("./presence");
  choosePresenceReading(false);
  return presenceWatch();
}

function answerConsole(listing: string, read = ioreg.exec.mock.calls.length - 1) {
  const probe = ioreg.exec.mock.calls[read];
  if (!probe) throw new Error("the app did not read the console lock");
  probe[3](null, listing);
}

async function startedWith(listing: string) {
  const watch = await start();
  answerConsole(listing);
  return watch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** macOS posting one of the notifications the app subscribed to. */
function post(name: string) {
  const heard = monitor.notices.get(name);
  if (!heard) throw new Error(`the app never subscribed to ${name}`);
  heard();
}

it("counts nobody present when the app starts on a locked Mac, until it is unlocked", async () => {
  const watch = await startedWith(lockedConsole);
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.emitter?.emit("unlock-screen");
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

it("does not count another user's console lock as its own", async () => {
  const watch = await startedWith(
    macConsoleRegistry(
      true,
      { uid: 502, onConsole: true, screenLocked: true },
      { ...ownSession, onConsole: false, screenLocked: true },
    ),
  );
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

// A passwordless lock screen sets the session’s screen flag without a console lock.
it("does not lock at startup on a passwordless screen", async () => {
  const watch = await startedWith(passwordlessScreen);
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

it("does not leave a lock behind after the display wakes from a passwordless screen", async () => {
  const watch = await startedWith(openConsole);
  post("NSWorkspaceScreensDidSleepNotification");
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.emitter?.emit("lock-screen");
  if (ioreg.exec.mock.calls.length > 1) answerConsole(passwordlessScreen);
  post("NSWorkspaceScreensDidWakeNotification");
  expect(watch.presence()).toEqual({ away: false, watched: true });
  expect(ioreg.exec.mock.calls.map(([file, args]) => [file, args])).toEqual([
    ["/usr/sbin/ioreg", ["-n", "Root", "-d1"]],
    ["/usr/sbin/ioreg", ["-n", "Root", "-d1"]],
  ]);
});

it("ignores a pending console read after a newer unlock", async () => {
  const watch = await startedWith(openConsole);
  monitor.emitter?.emit("lock-screen");
  monitor.emitter?.emit("unlock-screen");
  answerConsole(lockedConsole, 1);
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

// INF-13038: a screen saver's stop or a screen's wake that never arrived kept
// the computer away for good, so no card counted as seen and the music and
// the figures stayed paused while the person was there.
it("ends a screen saver whose stop never came at the unlock", async () => {
  const watch = await startedWith(openConsole);
  post("com.apple.screensaver.didstart");
  monitor.emitter?.emit("lock-screen");
  answerConsole(lockedConsole);
  post("com.apple.screensaver.didstop");
  expect(watch.presence()).toEqual({ away: true, watched: true });
  post("com.apple.screensaver.didstart");
  monitor.emitter?.emit("unlock-screen");
  expect(watch.presence()).toEqual({ away: false, watched: true });
});

it("ends a sleeping screen whose wake never came at the next touch, read from the system's idle time", async () => {
  vi.useFakeTimers();
  const watch = await startedWith(openConsole);
  monitor.idleSeconds = 600;
  post("NSWorkspaceScreensDidSleepNotification");
  await vi.advanceTimersByTimeAsync(10_000);
  // A wake from sleep with nobody touching it, as a Mac checking mail in the dark.
  monitor.emitter?.emit("resume");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(watch.presence()).toEqual({ away: true, watched: true });
  monitor.idleSeconds = 0;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(watch.presence()).toEqual({ away: false, watched: true });
});
