// POST /api/pulse: a weekly update's email links, followed with no sign-in (D50). See pulse-http.ts.
import { projectRuntime, projectUnavailable } from "./project-runtime.ts";
import { createPulseLinkHandler } from "./pulse-http.ts";

export async function POST(request: Request): Promise<Response> {
  const runtime = await projectRuntime();
  if (!runtime) return projectUnavailable();
  return createPulseLinkHandler({ origin: runtime.origin, follow: runtime.pulseLinks })(request);
}
