import { trackerUnsupportedError } from "../../../domain/errors/tools.ts";
import { TRACKER_KIND, type TrackerConfig } from "../../../domain/manifests.ts";
import type { TaskPlace, Tracker } from "../../../domain/trackers.ts";
import { clickupTracker } from "./clickup.ts";
import { githubTracker } from "./github.ts";
import { noneTracker } from "./none.ts";

export function makeTracker(config: TrackerConfig, place: TaskPlace = {}): Tracker {
  const { list, parent } = place;
  switch (config.kind) {
    case TRACKER_KIND.none:
      return noneTracker;
    case TRACKER_KIND.clickup:
      return clickupTracker({ ...config, ...(list && { list }) }, parent);
    case TRACKER_KIND.github:
      if (list !== undefined || parent !== undefined)
        throw trackerUnsupportedError("GitHub Issues");
      return githubTracker;
  }
}
