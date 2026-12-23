// Pure feedback-tab helpers. Kept out of lib/support.ts' import chain (api)
// so node --test can load them; lib/support.ts re-exports everything here.

import type { Feedback, FeedbackStatus } from "./support";

export type FeedbackTab = "all" | FeedbackStatus;

export function filterFeedback(list: Feedback[], tab: FeedbackTab): Feedback[] {
  return tab === "all" ? list : list.filter((f) => f.status === tab);
}
