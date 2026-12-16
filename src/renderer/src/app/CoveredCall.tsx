import type React from "react";
import { useSyncExternalStore } from "react";
import { CallChip } from "../design/voice/CallControls";
import { useCallFace } from "./useCallFace";

const cardMaximized = () => document.documentElement.hasAttribute("data-card-maximized");

function followMaximized(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-card-maximized"],
  });
  return () => observer.disconnect();
}

/** The top bar's control after the chip, or the last one before it. */
function besideChip(chip: HTMLElement): HTMLElement | undefined {
  const bar = chip.closest("[data-topbar]");
  const others = [...(bar?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])].filter(
    (button) => !chip.contains(button) && button.checkVisibility(),
  );
  const after = others.find(
    (button) => chip.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  return after ?? others.at(-1);
}

/** The call's chip in the top bar, while Settings or a maximized card covers the message box. */
export function CoveredCall({ covered, style }: { covered: boolean; style: React.CSSProperties }) {
  const call = useCallFace();
  const maximized = useSyncExternalStore(followMaximized, cardMaximized, () => false);
  return call && (covered || maximized) ? (
    <CallChip call={call} style={style} leavesFocusTo={besideChip} />
  ) : null;
}
