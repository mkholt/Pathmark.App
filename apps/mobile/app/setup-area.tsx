import { useState, useEffect, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { areaBoundaryError, boundaryFeature, type Coordinate } from '@pathmark/maps/boundary';
import { useArea } from '@/hooks/use-area';
import { useSession } from '@/api/session';
import { useMutation } from '@/api/use-mutation';
import type { RouterOutputs } from '@/api/client';
import { Action, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { AreaMapEditor } from '@/components/area-map-editor';
import { styles, tokens } from '@/theme';
export default function SetupAreaRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return id ? (
    <PrivateScreen>
      <SetupArea id={id} />
    </PrivateScreen>
  ) : (
    <Screen>
      <Notice error>Open an area before setting up its geometry.</Notice>
    </Screen>
  );
}
function SetupArea({ id }: { id: string }) {
  const edited = useRef(false);
  const { session, api } = useSession(),
    area = useArea(id),
    mutation = useMutation();
  const [rings, setRings] = useState<Coordinate[][]>([[]]),
    [touching, setTouching] = useState(false);
  const [draft, setDraft] = useState<RouterOutputs['getMapDraft']>(null),
    [selected, setSelected] = useState<string[]>([]),
    [reviewed, setReviewed] = useState(false);
  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.getMapDraft
      .query({ id })
      .then((d) => {
        if (active && d && !edited.current) {
          setDraft(d);
          setRings(d.boundary.geometry.coordinates.map((ring) => ring.slice(0, -1)));
          setSelected(d.roads.filter((r) => r.selected).map((r) => r.id));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api, id]);
  const allowed = area.data?.area.isCreator || session?.isAdmin;
  const valid = !areaBoundaryError(rings);
  return (
    <Screen scrollEnabled={!touching}>
      {area.loading && <Loading />}
      <Notice error>{area.error || mutation.error}</Notice>
      {allowed ? (
        <>
          <Notice>
            Draw an outer boundary (up to 50 km²), then add any areas you want to exclude from
            required coverage. Load OSM roads and review the remaining roadways.
          </Notice>
          <AreaMapEditor
            rings={rings}
            onChange={(next) => {
              edited.current = true;
              setRings(next);
              setDraft(null);
              setSelected([]);
              setReviewed(false);
            }}
            roads={draft?.roads}
            selected={selected}
            disabled={mutation.busy}
            onInteractionChange={setTouching}
          />
          <Notice>
            Pathmark uses your boundary to load OpenStreetMap roads. Loading roads does not send
            recorded GPS locations.
          </Notice>
          <Action
            title={mutation.busy ? 'Loading…' : 'Load OSM roads'}
            disabled={!valid || mutation.busy || area.data?.offline}
            onPress={() => {
              void mutation.run(async (client) => {
                const next = await client.importMapArea.mutate({
                  id,
                  boundary: boundaryFeature(rings[0], rings.slice(1)),
                });
                setDraft(next);
                setSelected(next.roads.filter((r) => r.selected).map((r) => r.id));
                setReviewed(false);
              });
            }}
          />
          {draft && (
            <>
              <Text selectable style={styles.heading}>
                Review required roadways
              </Text>
              <Notice>
                Only selected roadway interiors become coverage targets. Context remains available
                to the matcher.
              </Notice>
              {draft.roads.map((road) => (
                <View key={road.id} style={styles.card}>
                  <Text selectable style={styles.text}>
                    {road.name} · {road.highway}
                  </Text>
                  <Text selectable style={styles.detail}>
                    {road.eligible ? road.lengthM.toFixed(0) + ' m eligible' : 'Context only'}
                    {road.warning ? ' · ' + road.warning : ''}
                  </Text>
                  {road.eligible && (
                    <Action
                      secondary
                      title={
                        selected.includes(road.id)
                          ? 'Remove required roadway'
                          : 'Require this roadway'
                      }
                      disabled={mutation.busy}
                      onPress={() => {
                        setSelected((ids) =>
                          ids.includes(road.id)
                            ? ids.filter((v) => v !== road.id)
                            : [...ids, road.id],
                        );
                        setReviewed(false);
                      }}
                    />
                  )}
                </View>
              ))}
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: reviewed }}
                onPress={() => setReviewed((v) => !v)}
                style={{ minHeight: tokens.target.native, padding: tokens.space.md }}
              >
                <Text style={styles.text}>
                  {reviewed ? '☑' : '☐'} I reviewed the boundary, roadway selection and access.
                </Text>
              </Pressable>
              <Notice>
                Saving creates a new immutable map version. Existing walks keep their saved version;
                earlier coverage is not copied onto different IDs.
              </Notice>
              <Action
                title="Convert and save geometry"
                disabled={!reviewed || !selected.length || mutation.busy}
                onPress={() => {
                  void mutation.run(async (client) => {
                    await client.publishMapArea.mutate({
                      id,
                      draftId: draft.id,
                      requiredWayIds: selected,
                      reviewed: true,
                    });
                    router.replace({ pathname: '/areas/[id]', params: { id } });
                  });
                }}
              />
            </>
          )}
        </>
      ) : (
        !area.loading && <Notice>You do not have creator access to this area.</Notice>
      )}
    </Screen>
  );
}
