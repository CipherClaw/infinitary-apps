import { dictationKeyCap } from "@shared/dictation";
import * as m from "@shared/i18n/messages.generated";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { endCall, toggleMute, useCallStore } from "../call/callController";
import { thisDesktop } from "../design/core/desktop";
import type { CallFace } from "../design/voice/CallControls";
import type { VoiceInputProps } from "../design/voice/VoiceInput";
import { mainMessageRefusal } from "./composer";
import { useCommandKeys } from "./keyHints";
import { callFirstMate } from "./shellCommands";
import { useShellStore } from "./store";

/** The call on now as its controls draw it, or null while none is. */
export function useCallFace(): CallFace | null {
  const { state, liveAt, muted, heldOpen, working } = useCallStore(
    useShallow((s) => ({
      state: s.state,
      liveAt: s.liveAt,
      muted: s.muted,
      heldOpen: s.heldOpen,
      working: s.working > 0,
    })),
  );
  const endKeys = useCommandKeys("call.toggle");
  const muteKeys = useCommandKeys("call.mute");
  if (state !== "connecting" && state !== "live") return null;
  return {
    state,
    liveAt,
    muted,
    heldOpen,
    working,
    onEnd: endCall,
    onMute: toggleMute,
    endKeys,
    muteKeys,
  };
}

/** What the message box offers and shows of a call. */
export function useMessageBoxCall(): NonNullable<VoiceInputProps["call"]> {
  const face = useCallFace();
  const keys = useCommandKeys("call.toggle");
  const dictation = useShellStore((s) => s.dictation);
  const mutedWords = useMemo(
    () =>
      dictation?.enabled
        ? m.uiCallMutedKey({ key: dictationKeyCap(dictation.key, thisDesktop().keys) })
        : m.uiCallMuted(),
    [dictation],
  );
  const refused = useShellStore((s) => mainMessageRefusal(s) !== null);
  return { onCall: refused ? null : callFirstMate, keys, face, mutedWords };
}
