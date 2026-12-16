/**
 * The rule the app's own git cleanup keeps (INF-14073: "one at a time per
 * project with no such limit, and waits longer after one fails"): in any
 * order of fetches, cleanups that end well or fail, and time passing, in two
 * projects at once, a fetch starts a cleanup of its project unless that
 * project's last one still runs or failed too short a time ago. A bounded
 * check run on the real `GitCleanups`.
 */
import { expect, it } from "vitest";
import { GitCleanups } from "./gitCleanup";

const HOUR = 60 * 60 * 1000;
/** How long after each failure in a row no cleanup may start; the last holds for every one more. */
const WAIT_HOURS = [1, 2, 4, 8, 16, 24];
const PROJECTS = ["/one/.git", "/two/.git"] as const;
const LONGEST = 6;

/** `almost` and `over` move the clock to a millisecond before, and to, the end of a project's wait. */
const EVENTS = PROJECTS.flatMap((project) =>
  (["fetch", "ends", "fails", "almost", "over"] as const).map((kind) => ({ project, kind })),
);
type Event = (typeof EVENTS)[number];

class World {
  clock = 0;
  broken: string | undefined;
  /** What the rule says of each project, kept apart from the code under test. */
  private readonly rule = new Map(
    PROJECTS.map((project) => [project as string, { runs: false, failures: 0, failedAt: 0 }]),
  );
  private readonly asked = new Map<string, Promise<void>>();
  private readonly running = new Map<string, { ends: () => void; fails: (why: Error) => void }>();
  private readonly cleanups = new GitCleanups({
    clean: (project) =>
      new Promise((ends, fails) => {
        if (this.running.has(project)) this.broken = `two cleanups of ${project} at once`;
        this.running.set(project, { ends, fails });
      }),
    onFailure: () => {},
    now: () => this.clock,
  });

  private of(project: string) {
    return this.rule.get(project) as { runs: boolean; failures: number; failedAt: number };
  }

  private waitEnds(project: string): number {
    const { failures, failedAt } = this.of(project);
    if (failures === 0) return 0;
    return failedAt + (WAIT_HOURS[failures - 1] ?? 24) * HOUR;
  }

  can({ project, kind }: Event): boolean {
    if (kind === "fetch") return true;
    if (kind === "ends" || kind === "fails") return this.of(project).runs;
    return this.waitEnds(project) - (kind === "almost" ? 1 : 0) > this.clock;
  }

  async apply({ project, kind }: Event): Promise<void> {
    const expected = this.of(project);
    if (kind === "fetch") {
      const due = !expected.runs && this.clock >= this.waitEnds(project);
      const ran = this.running.has(project);
      const asked = this.cleanups.ask(project);
      const started = !ran && this.running.has(project);
      if (started !== due)
        this.broken ??= `a fetch in ${project} ${started ? "started" : "did not start"} a cleanup after ${expected.failures} failures, ${(this.clock - expected.failedAt) / HOUR} h after the last`;
      if (started) this.asked.set(project, asked);
      // A second one started beside the first never ends here: nothing holds its promise.
      else if (!this.broken) await asked;
      expected.runs ||= due;
      return;
    }
    if (kind === "almost" || kind === "over") {
      this.clock = this.waitEnds(project) - (kind === "almost" ? 1 : 0);
      return;
    }
    const running = this.running.get(project);
    this.running.delete(project);
    if (kind === "ends") running?.ends();
    else running?.fails(new Error("git's cleanup failed"));
    await this.asked.get(project);
    expected.runs = false;
    expected.failures = kind === "ends" ? 0 : expected.failures + 1;
    expected.failedAt = this.clock;
  }
}

/** The first project's cleanup failing `failures` times in a row, each as soon as it could run. */
const failedBefore = (failures: number): Event[] =>
  Array.from({ length: failures }, (): Event[] => [
    { project: PROJECTS[0], kind: "fetch" },
    { project: PROJECTS[0], kind: "fails" },
    { project: PROJECTS[0], kind: "over" },
  ]).flat();

async function play(events: readonly Event[]): Promise<World> {
  const world = new World();
  for (const event of events) {
    await world.apply(event);
    if (world.broken) break;
  }
  return world;
}

/** The first order that breaks the rule, in words; undefined when none of them does. */
async function firstBroken(): Promise<string | undefined> {
  for (let failures = 0; failures <= WAIT_HOURS.length + 1; failures++) {
    const before = failedBefore(failures);
    let standing: Event[][] = [[]];
    for (let length = 0; length <= LONGEST; length++) {
      const longer: Event[][] = [];
      for (const order of standing) {
        const world = await play([...before, ...order]);
        if (world.broken)
          return `${world.broken}; after ${failures} failures, then: ${order.map(({ kind, project }) => `${kind} ${project}`).join(", ")}`;
        for (const event of EVENTS) if (world.can(event)) longer.push([...order, event]);
      }
      standing = longer;
    }
  }
  return undefined;
}

it("starts a project's cleanup at a fetch unless one runs there or failed too recently", async () => {
  expect(await firstBroken()).toBeUndefined();
});
