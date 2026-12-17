import * as TaskManager from 'expo-task-manager';
import type { LocationObject } from 'expo-location';
import { LOCATION_TASK } from '@/tracking-model';
import { receiveLocationBatch, receiveTaskFailure } from '@/tracking';
// Required at module scope before Router entry: collection continues with no React screen.
if (!TaskManager.isTaskDefined(LOCATION_TASK))
  TaskManager.defineTask<{ locations: LocationObject[] }>(
    LOCATION_TASK,
    async ({ data, error }) => {
      try {
        if (error) await receiveTaskFailure();
        else await receiveLocationBatch(data.locations);
      } catch {
        await receiveTaskFailure().catch(() => undefined);
      }
    },
  );
