import type { FixtureContext } from "../fixtures.ts";
import { describeFixture, intakeFixture, otherDraftFixtures } from "../fixtures.ts";
import { routePath } from "../router.tsx";
import { confirmDraft } from "./contracts.ts";
import { DraftController } from "./controller.ts";
import { MemoryDraftRepository } from "./repository.ts";

/** Development-only in-memory draft controller for `?fixture=...` states. */
export function fixtureController(fixture: FixtureContext): DraftController {
  const path = routePath();
  const memory = new MemoryDraftRepository(
    fixture.intake !== "off"
      ? intakeFixture(fixture.intake, path)
      : path.startsWith("/start/")
        ? describeFixture(fixture.describe)
        : path.startsWith("/funding") && fixture.scenario !== "visitor"
          ? confirmDraft(describeFixture("kept"))
          : fixture.scenario === "visitor" || fixture.scenario === "returning"
            ? describeFixture("fresh")
            : intakeFixture("kept", path),
    fixture.drafts === "several" ? otherDraftFixtures() : [],
  );
  return new DraftController(
    fixture.describe === "storage-error" || fixture.intake === "storage-error"
      ? {
          load: (id) => memory.load(id),
          list: () => memory.list(),
          save: async () => {
            throw new Error("Example storage failure");
          },
        }
      : memory,
  );
}
