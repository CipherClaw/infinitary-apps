import * as m from "@shared/i18n/messages.generated";
/** What Settings -> Integrations says each place does with its sign-in where projects live (`DeviceForgeRows.tsx`). */

export const DEVICE_FORGE_WORDS = {
  /** What this Mac's own row says once computers sign in beside it. */
  get thisMacRole() {
    return m.settingsForgeThisMacRole();
  },
  /** What a computer's row says it does with its own sign-in, after where it runs. */
  get deviceRole() {
    return m.settingsForgeDeviceRole();
  },
  /** What the home's own work service's row says it does, beside the home on its Mac. */
  get homeWorkRole() {
    return m.settingsForgeHomeWorkRole();
  },
} as const;
