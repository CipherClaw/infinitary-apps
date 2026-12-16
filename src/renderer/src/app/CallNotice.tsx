import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef } from "react";
import { type CallProblem, dismissCallProblem, useCallStore } from "../call/callController";
import { Button } from "../design";
import { mainMessageRefusal } from "./composer";
import { NoticeStrip } from "./NoticeStrip";
import { callFirstMate, openLiveVoiceModels } from "./shellCommands";
import { useShellStore } from "./store";

/** What the line says of each end, and the one thing to do about it. */
const LINES: Record<CallProblem, { words: () => string; button: () => string; press: () => void }> =
  {
    dropped: { words: m.shellCallDropped, button: m.shellCallAgain, press: callFirstMate },
    "not-started": {
      words: m.shellCallNotStarted,
      button: m.shellCallTryAgain,
      press: callFirstMate,
    },
    unavailable: {
      words: m.shellCallUnavailable,
      button: m.shellCallOpenSettings,
      press: () => openLiveVoiceModels(),
    },
    busy: { words: m.shellCallBusy, button: m.shellCallTryAgain, press: callFirstMate },
  };

/**
 * The line under the message box after a call that ended without the
 * captain, or could not start (docs/live-voice.md, "A call that ends by
 * itself"). It stays until they call again or send a message.
 */
export function CallNotice({ width }: { width: string }) {
  const problem = useCallStore((s) => s.problem);
  const sent = useShellStore((s) => s.lastTurnSeq);
  const refused = useShellStore(mainMessageRefusal);
  const sentBefore = useRef(sent);
  useEffect(() => {
    if (sentBefore.current === sent) return;
    sentBefore.current = sent;
    dismissCallProblem();
  }, [sent]);
  if (!problem) return null;
  const line = LINES[problem];
  const off = line.press === callFirstMate ? refused : null;
  return (
    <NoticeStrip width={width} role="status" data-call-notice={problem}>
      <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {line.words()}
      </span>
      <Button
        variant="secondary"
        size="sm"
        onClick={line.press}
        off={off !== null}
        note={off ?? undefined}
        style={{ flexShrink: 0 }}
      >
        {line.button()}
      </Button>
    </NoticeStrip>
  );
}
