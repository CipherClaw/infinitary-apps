import { cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { signInAgainCard } from "../orchestrator/hostCards";

// INF-14374's approved plan, part 1: "this computer" means only the computer whose screen shows
// it, so the cards the first mate's computer wrote itself reach a phone naming that computer, as a
// window on another computer already names them; that window and the first mate's own still get
// the words as written.
describe("the first mate's own cards on a phone", () => {
  it("name its computer for a phone and stay as written for a computer's window", async () => {
    const at = await home({ name: () => "Mac mini" });
    const phone = await connectClient(await at.join("view", "Kun's iPhone"), {
      system: { system: "ios" },
    });
    const laptop = await connectClient(await at.join("view", "MacBook Pro"), {
      system: { system: "macos" },
    });
    const card = cardSchema.parse({
      ...signInAgainCard(
        "card-sign-in-codex",
        { kind: "provider", id: "codex", name: "Codex" },
        "MacBook Pro",
      ),
      status: "ready",
      createdAt: 1000,
    });
    at.events.emit("inf:cards", [card]);
    const [onPhone] = (await phone.push((push) => push.channel === "inf:cards")).payload as {
      title: string;
      body: string;
    }[];
    const [onLaptop] = (await laptop.push((push) => push.channel === "inf:cards")).payload as {
      title: string;
      body: string;
    }[];
    expect(onPhone?.title).toBe("Sign in to Codex on Mac mini");
    expect(onPhone?.body).toContain(
      "Your first mate moved to Mac mini from MacBook Pro, which keeps its own sign-ins. Sign in to Codex on Mac mini so your first mate and crew can use it.",
    );
    expect(onLaptop?.title).toBe("Sign in to Codex on this computer");
    expect(onLaptop?.body).toBe(card.body);
    await phone.close();
    await laptop.close();
  });
});
