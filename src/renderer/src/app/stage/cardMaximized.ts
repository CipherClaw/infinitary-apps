import { useSyncExternalStore } from "react";

/** Whether a card is maximized over the main message: the mark `CardLayer` keeps on the page's root. */
export const cardMaximized = () => document.documentElement.hasAttribute("data-card-maximized");

export function followCardMaximized(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-card-maximized"],
  });
  return () => observer.disconnect();
}

export const useCardMaximized = () =>
  useSyncExternalStore(followCardMaximized, cardMaximized, () => false);
