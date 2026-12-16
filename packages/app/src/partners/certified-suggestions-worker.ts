import { rankCertifiedSuggestions } from "./certified-suggestions-rank.ts";

self.onmessage = (event: MessageEvent<Parameters<typeof rankCertifiedSuggestions>>) => {
  self.postMessage(rankCertifiedSuggestions(...event.data));
};
