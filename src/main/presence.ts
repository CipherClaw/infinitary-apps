import { execFile } from "node:child_process";
import { settingFrom } from "@shared/envSettings";
import { type BrowserWindow, powerMonitor, systemPreferences } from "electron";
import { hostEnv } from "../core/hostEnv";
import { hostPlatform } from "../core/platform";
import { PresenceWatch } from "./presenceWatch";
import { watchWindowsDisplay } from "./windowsDisplay";

/**
 * Whether someone is at this computer (docs/ambient-music.md, "When nobody
 * is at the computer"), from what the system tells the app (./presenceWatch.ts).
 * A Mac and a Windows PC say it; a Linux desktop says none of it through
 * Electron, so there nobody is ever away and `watched` is false. Linux's
 * idle reading can answer zero forever on some Wayland desktops, so a card's
 * seen report reads idle time only where `watched` is true.
 */
let watch: PresenceWatch | null = null;
let readsSystem = true;

/**
 * Called once before any window opens. An isolated run reads no presence, so
 * every journey sees cards marked seen as on a computer that cannot tell;
 * `INFINITARY_PRESENCE=system` reads this computer's own there anyway.
 */
export function choosePresenceReading(isolated: boolean): void {
  readsSystem = !isolated || settingFrom(process.env, "PRESENCE") === "system";
}

/**
 * The session's screen flag also covers a passwordless login window. The
 * root's console lock applies only to the session actually on that console.
 */
function ownSessionLocked(ioreg: string, uid: number | undefined): boolean {
  if (uid === undefined || !/^[ \t]*"IOConsoleLocked"[ \t]*=[ \t]*Yes[ \t]*$/m.test(ioreg))
    return false;
  const users = ioreg.match(/^[ \t]*"IOConsoleUsers"[ \t]*=[ \t]*\((.*)\)$/m)?.[1];
  const ownUser = new RegExp(`"kCGSSessionUserIDKey"\\s*=\\s*${uid}(?!\\d)`);
  return (users?.match(/\{[^{}]*\}/g) ?? []).some(
    (entry) => ownUser.test(entry) && /"kCGSSessionOnConsoleKey"\s*=\s*Yes(?=[\s,}])/.test(entry),
  );
}

function watchMacLock(started: PresenceWatch, unlock: () => void): void {
  // An unlock or a newer lock event supersedes a read already in flight.
  let revision = 0;
  let lockEventSinceUnlock = false;
  const read = () => {
    const at = ++revision;
    // i18n-exempt: a read-only system tool's arguments, read by no person
    execFile(
      "/usr/sbin/ioreg",
      ["-n", "Root", "-d1"],
      { env: hostEnv(), timeout: 5_000 },
      (error, out) => {
        if (at !== revision) return;
        if (!error) started.set("locked", ownSessionLocked(out, process.getuid?.()));
        started.set("checking-lock", false);
      },
    );
  };
  powerMonitor.on("lock-screen", () => {
    lockEventSinceUnlock = true;
    read();
  });
  powerMonitor.on("unlock-screen", () => {
    revision += 1;
    lockEventSinceUnlock = false;
    unlock();
    started.set("checking-lock", false);
  });
  systemPreferences.subscribeWorkspaceNotification("NSWorkspaceScreensDidWakeNotification", () => {
    if (lockEventSinceUnlock) {
      // A password can become required in the dark, with no further lock event.
      started.set("checking-lock", true);
      read();
    }
    started.set("screen-off", false);
  });
  // The event reports only a change, and Electron reads an existing lock as idle.
  read();
}

export function presenceWatch(): PresenceWatch {
  if (watch) return watch;
  const platform = hostPlatform();
  const started = new PresenceWatch(
    readsSystem && (platform === "darwin" || platform === "win32"),
    () => powerMonitor.getSystemIdleTime(),
  );
  watch = started;
  if (!started.watched) return started;
  // An unlock also ends the display and saver reasons, even if their stop events never came.
  const unlock = () => {
    started.set("locked", false);
    started.touched();
  };
  if (platform === "darwin") {
    watchMacLock(started, unlock);
    // Fast user switching: another person's session took the screen.
    powerMonitor.on("user-did-resign-active", () => started.set("other-session", true));
    powerMonitor.on("user-did-become-active", () => started.set("other-session", false));
    systemPreferences.subscribeWorkspaceNotification("NSWorkspaceScreensDidSleepNotification", () =>
      started.set("screen-off", true),
    );
    // Not in Apple's documents, though long posted by the screen saver.
    systemPreferences.subscribeNotification("com.apple.screensaver.didstart", () =>
      started.set("screen-saver", true),
    );
    systemPreferences.subscribeNotification("com.apple.screensaver.didstop", () =>
      started.set("screen-saver", false),
    );
  } else {
    powerMonitor.on("lock-screen", () => started.set("locked", true));
    powerMonitor.on("unlock-screen", unlock);
    if (powerMonitor.getSystemIdleState(1) === "locked") started.set("locked", true);
  }
  return started;
}

/**
 * Tells the window's page each time someone leaves this computer or comes
 * back. On Windows the display's own state reaches the app only through a
 * window, so each window also listens for it there.
 */
export function followPresence(win: BrowserWindow): void {
  const watched = presenceWatch();
  const stop = watched.listen((presence) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send("inf:window:presence", presence);
  });
  const stopDisplay =
    watched.watched && hostPlatform() === "win32"
      ? watchWindowsDisplay(win, (off) => watched.set("screen-off", off))
      : null;
  win.once("closed", () => {
    stop();
    stopDisplay?.();
  });
}
