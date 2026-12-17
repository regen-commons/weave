import { useRef, useState, type ReactNode } from "react";
import type { FixtureContext } from "../fixtures.ts";
import { SocialContext } from "./context.tsx";
import { createSocialFixture } from "./fixture.ts";

/** Development-only fixture social provider, kept out of the production entry bundle. */
export function SocialFixtureProvider({ fixture, children }: { fixture: FixtureContext; children: ReactNode }) {
  const outcome = useRef(fixture.certified);
  outcome.current = fixture.certified;
  const [service] = useState(() => createSocialFixture(fixture.scenario, fixture.asOf, () => outcome.current, fixture.projects));
  const [state, setState] = useState(service.snapshot);
  return (
    <SocialContext.Provider
      value={{ service, state, refresh: () => setState(service.snapshot()), today: fixture.asOf, mode: "fixture" }}
    >
      {children}
    </SocialContext.Provider>
  );
}
