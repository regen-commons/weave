import { observeApi } from "./usage.ts";
// GET /api/pulse-run is the weekly update's daily Vercel Cron run (D50). See pulse-run.ts.
import { catalogFunds } from "./pulse-compose.ts";
import { createPulseRunHandler } from "./pulse-run.ts";
import { connectPulseJob } from "./pulse-store.ts";

export const GET = observeApi("pulse-run", createPulseRunHandler({
  env: process.env,
  connect: connectPulseJob,
  findFunds: catalogFunds(process.env.WEAVE_APP_ORIGIN ?? "https://weave.regencommons.com"),
}));
