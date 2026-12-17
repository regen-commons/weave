import { lazy, Suspense, useState } from "react";

const LazyFeedbackSheet = lazy(() =>
  import("./FeedbackSheet.tsx").then((module) => ({ default: module.FeedbackSheet })),
);

/**
 * The feedback tab on every page, and the sheet it opens (`rc-feedback-tab`). On a phone a focused step
 * leaves the tab out, where it would sit over the step's fields. The prototype build has no server, so
 * it has no tab.
 */
export function Feedback({ pathname, form }: { pathname: string; form: boolean }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  if (__WEAVE_PROTOTYPE__) return null;
  return (
    <>
      <button
        className="rc-feedback-tab"
        type="button"
        aria-haspopup="dialog"
        data-from={form ? "wide" : undefined}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
      >
        Feedback
      </button>
      {opened && (
        <Suspense fallback={null}>
          <LazyFeedbackSheet pathname={pathname} open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
