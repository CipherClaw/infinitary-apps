import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aDevice, COMPUTER, deviceNoun, HERE, HERE_IN, HOME, hereAs } from "./deviceNames";
import type { DeviceSystem } from "./devices";
import { inLanguage } from "./i18n/current";
import * as m from "./i18n/messages.generated";
import { platformProfile } from "./platform";
import { remoteLoginWords } from "./remoteLogin";

describe("what a device is called (the captain's computer everywhere)", () => {
  it("calls every computer a computer, Macs included, and a phone a phone", () => {
    const named = (system: DeviceSystem | undefined) => deviceNoun({ system });
    expect(named("macos")).toBe("computer");
    expect(named("linux")).toBe("computer");
    expect(named("windows")).toBe("computer");
    expect(named("ios")).toBe("phone");
    expect(named("android")).toBe("phone");
    expect(aDevice({ system: "ios" })).toBe("a phone");
    expect(aDevice({ system: "android" })).toBe("a phone");
    expect(aDevice({ system: "linux" })).toBe("a computer");
  });

  it("calls a device that never said what it is a computer", () => {
    expect(deviceNoun({})).toBe("computer");
    expect(aDevice({ system: undefined })).toBe("a computer");
  });

  it("names this computer the same way on a Mac, on Linux and on Windows", () => {
    for (const platform of ["darwin", "linux", "win32"]) {
      const system = platformProfile(platform).system ?? undefined;
      expect(deviceNoun({ system })).toBe(COMPUTER.one);
    }
    expect(HERE).toEqual({ this: "this computer", This: "This computer" });
    expect(HOME.the).toBe("the computer where your first mate lives");
    expect(COMPUTER).toEqual({
      one: "computer",
      One: "Computer",
      many: "computers",
      Many: "Computers",
    });
  });
});

// INF-1352's plan, piece 2: the sentences that still say "this computer" name the first mate's
// computer when another computer shows them.
describe("the first mate's computer named on a view", () => {
  it("names it in a sentence its computer says of itself, and leaves it as written there", () => {
    const said = remoteLoginWords.finding({ name: "Mac mini" });
    expect(said).toContain(HERE.this);
    expect(hereAs(said, "MacBook Pro")).toBe(said.replaceAll(HERE.this, "MacBook Pro"));
    expect(hereAs(said, "MacBook Pro")).not.toContain(HERE.this);
    expect(hereAs(`${HERE.This} only.`, "MacBook Pro")).toBe("MacBook Pro only.");
    expect(hereAs(said, null)).toBe(said);
  });
});

// INF-14374's approved plan, part 1: the naming works in every catalog language, not only English,
// so a window in German no longer shows "diesem Computer" for the first mate's computer.
describe("the first mate's computer named in every catalog language", () => {
  const languages = readdirSync(join(import.meta.dirname, "i18n", "messages"));

  it("knows how each catalog language writes this computer", () => {
    expect(Object.keys(HERE_IN).sort()).toEqual([...languages].sort());
    for (const language of languages) {
      const forms = (HERE_IN[language] ?? []).map((form) =>
        typeof form === "string" ? form : form[0],
      );
      expect(forms, language).toContain(inLanguage(language, () => m.placeThisComputer()));
    }
  });

  it("names it in a sentence each language's catalog gives", () => {
    const named = (language: string) =>
      hereAs(
        inLanguage(language, () => m.settingsPolicyRunbooksMissing({ items: "Release notes" })),
        "Mac mini",
      );
    expect(named("en")).toBe("Not installed on Mac mini: Release notes.");
    expect(named("de")).toBe("Auf Mac mini nicht installiert: Release notes.");
    expect(named("pt-BR")).toBe("Não instalados em Mac mini: Release notes.");
    expect(named("ru")).toBe("Не установлены на Mac mini: Release notes.");
    expect(named("ja")).toBe("Mac miniにはインストールされていません: Release notes。");
    expect(named("zh-Hans")).toBe("未在Mac mini上安装：Release notes。");
    expect(named("ar")).toBe("غير مثبّتة على Mac mini: Release notes.");
    expect(named("pl")).toBe("Niezainstalowane na komputerze Mac mini: Release notes.");
    expect(
      hereAs(
        inLanguage("de", () => m.settingsBudgetHint()),
        "Mac mini",
      ),
    ).toBe(
      "Gezählt nach den geschätzten Kosten jeder Antwort auf jedem Computer, ab Mitternacht, Montag oder dem 1. in der Zeit von Mac mini.",
    );
  });
});
