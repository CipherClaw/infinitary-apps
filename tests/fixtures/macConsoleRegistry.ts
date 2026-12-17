type ConsoleSession = { uid: number; onConsole: boolean; screenLocked: boolean };

/** The lock and session fields from `ioreg -n Root -d1`; unrelated properties and names are omitted. */
export function macConsoleRegistry(consoleLocked: boolean, ...sessions: ConsoleSession[]): string {
  const users = sessions.map(
    ({ uid, onConsole, screenLocked }) =>
      `{"kCGSSessionOnConsoleKey"=${onConsole ? "Yes" : "No"},"kCGSessionLoginDoneKey"=Yes,"CGSSessionScreenIsLocked"=${screenLocked ? "Yes" : "No"},"kCGSSessionUserIDKey"=${uid}}`,
  );
  return `      "IOConsoleLocked" = ${consoleLocked ? "Yes" : "No"}\n      "IOConsoleUsers" = (${users.join(",")})\n`;
}
