import type { TrackerConfig } from "../../../domain/manifests.ts";
import { TRACKER_KIND, type Tracker } from "../../../domain/trackers.ts";
import { clickupTracker } from "./clickup.ts";
import { githubTracker } from "./github.ts";
import { noneTracker } from "./none.ts";

export function makeTracker(config: TrackerConfig): Tracker {
  switch (config.kind) {
    case TRACKER_KIND.none:
      return noneTracker;
    case TRACKER_KIND.clickup:
      return clickupTracker(config);
    case TRACKER_KIND.github:
      return githubTracker;
  }
}
