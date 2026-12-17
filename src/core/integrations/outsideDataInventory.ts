import type { KeptOutsideData } from "@shared/savedOutsideData";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import type { IntegrationBinding } from "./binding";
import type { IntegrationSettingsStore } from "./store";

/**
 * Each fenced kind kept for a while, and for how long: a binding's own
 * label (`IntegrationBinding.kept`) and the labels its connections keep
 * (`IntegrationBinding.keptLabels`), the latter only those in `fenced`
 * when it is given.
 */
export function keptOutsideKinds(
  bindings: readonly IntegrationBinding[],
  fenced?: ReadonlySet<string>,
): KeptOutsideData[] {
  return bindings.flatMap(({ fence, kept, keptLabels }) => [
    ...(fence && kept ? [{ label: fence, days: kept.days, what: kept.what }] : []),
    ...(keptLabels ?? [])
      .filter((entry) => !fenced || fenced.has(entry.label))
      .map((entry) => ({ label: entry.label, days: entry.days, what: entry.what })),
  ]);
}

/**
 * The names a call reached each kept kind by before its words were
 * fenced: its identity, its connections' ids and their names now
 * (`LegacyCalls`).
 */
export function legacyOutsideCalls(
  bindings: readonly IntegrationBinding[],
  store: IntegrationSettingsStore,
): LegacyCalls[] {
  const settings = store.read();
  return bindings.flatMap((binding) => {
    if (!binding.fence || !binding.kept) return [];
    const ids = [
      ...(binding.identity ? [binding.identity.id] : []),
      ...binding.connections().map((connection) => connection.id),
    ];
    const names = new Set([
      ...ids,
      ...(binding.identity ? [binding.identity.name] : []),
      ...ids.flatMap((id) => settings[id]?.name ?? []),
    ]);
    return [{ label: binding.fence, names: [...names] }];
  });
}
