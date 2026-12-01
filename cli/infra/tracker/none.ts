import { noTrackerError, noTrackerToWriteError } from "../../../domain/errors/tools.ts";
import type { Task } from "../../../domain/tasks.ts";
import { TRACKER_KIND, type Tracker } from "../../../domain/trackers.ts";

/** No tracker configured: `tenbox start <id> --title "..."` is the only way in. */
export const noneTracker: Tracker = {
  kind: TRACKER_KIND.none,
  getTask(id): Promise<Task> {
    return Promise.reject(noTrackerError(id));
  },
  updateTaskStatus() {
    return Promise.reject(noTrackerToWriteError());
  },
  createTask() {
    return Promise.reject(noTrackerToWriteError());
  },
};
