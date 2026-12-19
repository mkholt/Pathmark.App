import { GpsRecordings } from '@/components/gps-recordings';
import { Notice, Screen } from '@/components/ui';

export default function PrivateRecordingsRoute() {
  return (
    <Screen keepAboveBottomBar>
      <Notice>
        Stop the walk before exporting or deleting its recording. Exports contain raw locations;
        keep them private.
      </Notice>
      <GpsRecordings />
    </Screen>
  );
}
