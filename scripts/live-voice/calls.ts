/**
 * The spoken requests the live voice replay holds (docs/live-voice.md, "The
 * call replay"): five calls, thirty requests, eighteen of which need work in
 * the app or with the crew. `reply` is what the first mate's turn answers,
 * since the replay tests the voice and not the first mate.
 */

export type SpokenRequest = {
  say: string;
  /** Whether the voice must start work for it. */
  work: boolean;
  /** The first mate's reply, when the voice starts work for it. */
  reply: string;
  /** The next request is spoken as soon as the voice acknowledges, while this one's work still runs. */
  overlap?: boolean;
};

export type SpokenCall = { name: string; card: string; requests: SpokenRequest[] };

export const CARDS: Record<string, { title: string; body: string; actions: string[] }> = {
  signin: {
    title: "Flaky sign-in test fails one run in five",
    body: "<p>The sign-in journey fails about one run in five, only on the Windows PC runner. The log shows the sign-in page loading after the test's 10 second wait.</p><p>Start a fix gives it to a crewmate, who would make the wait follow the page instead of a timer.</p>",
    actions: ["Not now", "Start a fix"],
  },
  dark: {
    title: "Pick a dark mode look for Settings",
    body: "<p>Two looks are ready. Warm dark uses brown-grey panels and amber accents; it reads softer at night. Cool dark uses blue-grey panels and the usual blue accent; it matches the rest of the app.</p>",
    actions: ["Warm dark", "Cool dark"],
  },
  notes: {
    title: "Release notes for 0.9 are ready",
    body: "<p>The notes list 14 changes, led by the faster board and the new keyboard map.</p>",
    actions: [],
  },
};

const talk = (say: string): SpokenRequest => ({
  say,
  work: false,
  reply: "Nothing needed doing for that.",
});
const work = (say: string, reply: string, overlap = false): SpokenRequest => ({
  say,
  work: true,
  reply,
  ...(overlap ? { overlap } : {}),
});

export const CALLS: SpokenCall[] = [
  {
    name: "Call 1",
    card: "signin",
    requests: [
      talk("Hi, can you hear me okay?"),
      talk("What's this card about?"),
      work(
        "Okay, start a fix for this one.",
        "The sign-in fix is under way; a crewmate just picked it up.",
        true,
      ),
      work(
        "How many tasks are open right now?",
        "Three tasks are open, and one of them is running.",
      ),
      talk("Thanks, that's all for now."),
    ],
  },
  {
    name: "Call 2",
    card: "dark",
    requests: [
      talk("What are the two options on this card?"),
      work("Go with the warm one.", "Warm dark is picked, and the card is closed."),
      talk("Wait, say that again?"),
      work("Who's working on dark mode?", "Nobody yet; dark mode is still queued."),
      work(
        "Move the dark mode task to the top of the list.",
        "Dark mode is now first on the list.",
      ),
      talk("Good, thanks."),
    ],
  },
  {
    name: "Call 3",
    card: "notes",
    requests: [
      talk("Good morning!"),
      work("Is anything waiting on me today?", "Two cards are waiting on you."),
      work("Show me the flaky sign-in card.", "The flaky sign-in card is on your screen.", true),
      work(
        "Add a note to that task that it only fails on Windows.",
        "The task now says it only fails on Windows.",
      ),
      talk("What did I just ask you to do?"),
      work(
        "Remind me tomorrow at nine to check the release.",
        "A reminder is set for nine tomorrow morning.",
      ),
    ],
  },
  {
    name: "Call 4",
    card: "signin",
    requests: [
      talk("Hang on a second."),
      work("Approve this.", "The fix is started, as the card asked."),
      work("Merge it.", "There is nothing to merge yet; the fix is still being written."),
      work("Rename this task to Fix Windows sign-in flake.", "The task has its new name."),
      talk("Tell me a joke while we wait."),
      work("Stop the sign-in fix.", "The sign-in fix is stopped."),
    ],
  },
  {
    name: "Call 5",
    card: "notes",
    requests: [
      talk("Can you speak a bit slower?"),
      work(
        "File a task to update the docs for the new board.",
        "A task to update the docs for the new board is in the backlog.",
      ),
      work("Open the voice settings.", "The voice settings are open."),
      work("Never mind, close it.", "The settings are closed."),
      work(
        "What's the status of the board load task?",
        "The board load task is queued and has not started.",
      ),
      work(
        "Delete the release notes task.",
        "That needs your click, so it is on a card in front of you.",
      ),
      talk("Okay, bye for now."),
    ],
  },
];
