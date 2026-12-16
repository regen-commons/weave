import { createContext } from "react";
import type { DraftStore } from "./controller.ts";
export const DraftContext = createContext<{ controller: DraftStore; fixture: boolean } | null>(null);
