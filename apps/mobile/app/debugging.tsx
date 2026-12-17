import { useState } from 'react';
import { router } from 'expo-router';
import { useSession } from '@/api/session';
import { Action, Loading, Notice, Screen } from '@/components/ui';
import { useAreas } from '@/hooks/use-areas';

export default function DebuggingRoute() {
  const { session } = useSession();
  const [choosingArea, setChoosingArea] = useState(false);
  return (
    <Screen>
      {session?.isAdmin && (
        <>
          <Action
            title="Record a GPS trace"
            onPress={() => setChoosingArea(true)}
            disabled={choosingArea}
          />
          {choosingArea && <RecordingAreas />}
        </>
      )}
      <Action
        secondary
        title="Private recordings"
        onPress={() => router.push('/private-recordings')}
      />
      <Action secondary title="Google compatibility" onPress={() => router.push('/google-test')} />
    </Screen>
  );
}

function RecordingAreas() {
  const areas = useAreas();
  const reviewedAreas = areas.data?.filter((area) => area.graphId);
  return (
    <>
      <Notice>Choose a reviewed area for your own adult test walk.</Notice>
      {areas.loading && <Loading />}
      <Notice error>{areas.error}</Notice>
      {!!areas.error && <Action secondary title="Retry" onPress={areas.reload} />}
      {!areas.loading && !areas.error && !reviewedAreas?.length && (
        <Notice>Set up and review an area before recording a trace.</Notice>
      )}
      {reviewedAreas?.map((area) => (
        <Action
          key={area.id}
          secondary
          title={`Open ${area.name}`}
          onPress={() =>
            router.push({ pathname: '/areas/[id]', params: { id: area.id, debug: 'gps' } })
          }
        />
      ))}
    </>
  );
}
