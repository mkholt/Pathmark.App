import { Alert, Button, FileInput, Group, Modal, Stack, Text, Title } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useApi } from './api';
import { apiErrorMessage, type MapView, type RouterOutputs } from './client';
import { Failure } from './components';
import { MAX_GPX_BYTES, parseGpx } from './gpx';
import { CoverageMap } from './coverage-map';
import type { MatchRequest, MatchResult } from './gpx-match.worker';

function matchInBrowser(request: MatchRequest, signal: AbortSignal): Promise<MatchResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./gpx-match.worker.ts', import.meta.url), {
      type: 'module',
    });
    const clean = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const fail = () => {
      clean();
      reject(new Error('Could not match this track. Try a shorter track or a different file.'));
    };
    const cancel = () => {
      clean();
      reject(signal.reason);
    };
    worker.onmessage = (event: MessageEvent<MatchResult | null>) => {
      if (!event.data) return fail();
      clean();
      resolve(event.data);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    signal.addEventListener('abort', cancel, { once: true });
    try {
      worker.postMessage(request);
    } catch {
      fail();
    }
  });
}

export function GpxReport({ map, close }: { map: MapView; close: () => void }) {
  const api = useApi();
  const [file, setFile] = useState<File | null>(null);
  const [match, setMatch] = useState<MatchResult>();
  const [preview, setPreview] = useState<{
    overlay: RouterOutputs['getMapBundle']['overlay'];
    shared: number[];
  }>();
  const [receipt, setReceipt] = useState<RouterOutputs['submitCoverage']>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<'matching' | 'sharing' | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const review = async () => {
    if (!file || work.current) return;
    setError(undefined);
    if (file.size > MAX_GPX_BYTES) {
      setError('This file is larger than 5 MB. Choose a shorter track.');
      return;
    }
    const controller = new AbortController();
    work.current = controller;
    const { signal } = controller;
    setBusy('matching');
    try {
      let segments;
      try {
        const xml = await file.text();
        signal.throwIfAborted();
        segments = parseGpx(xml);
      } catch (cause) {
        if (!signal.aborted)
          setError(
            cause instanceof Error && cause.name === 'Error'
              ? cause.message
              : 'Could not read the file. Choose it again.',
          );
        return;
      }
      const packet = await api.getMapBundle.query({ id: map.id }, { signal });
      const area = await api.getArea.query({ id: map.id }, { signal });
      const result = await matchInBrowser({ mapId: map.id, packet, segments }, signal);
      if (!signal.aborted) {
        setFile(null);
        setMatch(result);
        setPreview({
          overlay: packet.overlay,
          shared: area.graph?.id === packet.descriptor.id ? area.sharedChunkIds : [],
        });
      }
    } catch (cause) {
      if (!signal.aborted) setError(apiErrorMessage(cause));
    } finally {
      work.current = null;
      if (!signal.aborted) setBusy(null);
    }
  };

  const share = async () => {
    if (receipt || !match?.payload.confirmedChunkIds.length || work.current) return;
    const controller = new AbortController();
    work.current = controller;
    const { signal } = controller;
    setBusy('sharing');
    setError(undefined);
    try {
      const area = await api.getArea.query({ id: map.id }, { signal });
      signal.throwIfAborted();
      if (area.graph?.id !== match.payload.graphId) {
        setMatch(undefined);
        setError(
          'The roadway map changed. Choose the file again to review it against the new map.',
        );
        return;
      }
      const result = await api.submitCoverage.mutate(match.payload, { signal });
      if (!signal.aborted) setReceipt(result);
    } catch (cause) {
      if (!signal.aborted) setError(apiErrorMessage(cause));
    } finally {
      work.current = null;
      if (!signal.aborted) setBusy(null);
    }
  };
  const length = (metres: number) => `${Math.round(metres).toLocaleString()} m`;
  return (
    <Modal
      opened
      onClose={close}
      title="Report coverage from GPX"
      size={match && !receipt ? 'min(80rem, 100%)' : 'md'}
      centered
      withCloseButton={busy !== 'sharing'}
      closeOnEscape={busy !== 'sharing'}
      closeOnClickOutside={false}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void (match ? share() : review());
        }}
      >
        <Stack>
          <Text fw={600}>{map.name}</Text>
          <Failure message={error} />
          {receipt ? (
            <Alert title="Shared coverage updated" role="status">
              Report received for {length(receipt.confirmedLengthM)} of roadway. This may include
              roadway already covered.
            </Alert>
          ) : match ? (
            match.payload.confirmedChunkIds.length ? (
              <div className="area-roadway-review">
                {preview && (
                  <Stack>
                    <CoverageMap
                      bounds={preview.overlay.bounds}
                      pieces={preview.overlay.pieces}
                      selected={new Set(match.payload.confirmedChunkIds)}
                      covered={new Set(preview.shared)}
                      focused={null}
                    />
                  </Stack>
                )}
                <Stack gap="sm">
                  <Title order={3} size="h4">
                    Matched road stretches
                  </Title>
                  <Text role="status">
                    Confirmed {length(match.lengthM)} across{' '}
                    {match.payload.confirmedChunkIds.length} roadway{' '}
                    {match.payload.confirmedChunkIds.length === 1 ? 'section' : 'sections'} on this
                    map. GPX does not establish GPS accuracy or prove delivery.
                  </Text>
                  {preview && (
                    <ul className="roadway-groups">
                      {preview.overlay.pieces.features
                        .filter(({ properties }) =>
                          match.payload.confirmedChunkIds.includes(properties.chunkId),
                        )
                        .map(({ properties }) => (
                          <li key={properties.chunkId}>
                            {properties.roadName || `Section ${properties.chunkId}`} ·{' '}
                            {length(properties.lengthM)}
                          </li>
                        ))}
                    </ul>
                  )}
                </Stack>
              </div>
            ) : (
              <Text role="status">
                No roadway coverage was confirmed on this map. Nothing was shared. Try a different
                track or map.
              </Text>
            )
          ) : (
            <>
              <Text size="sm">
                Your browser matches the track. Sharing sends confirmed roadway sections and walk
                times, not the file or GPS points.
              </Text>
              <FileInput
                label="GPX file"
                description="Choose a timestamped track up to 5 MB."
                placeholder="Choose a GPX file"
                accept=".gpx,application/gpx+xml"
                value={file}
                onChange={(next) => {
                  setFile(next);
                  setError(undefined);
                }}
                disabled={busy !== null}
              />
            </>
          )}
          <Group justify="flex-end">
            <Button
              variant={receipt ? 'filled' : 'default'}
              onClick={close}
              disabled={busy === 'sharing'}
            >
              {receipt ? 'Done' : 'Cancel'}
            </Button>
            {match && !receipt && (
              <Button
                variant="default"
                disabled={busy !== null}
                onClick={() => {
                  setError(undefined);
                  setMatch(undefined);
                }}
              >
                Choose another file
              </Button>
            )}
            {!receipt && (!match || match.payload.confirmedChunkIds.length > 0) && (
              <Button type="submit" loading={busy !== null} disabled={!match && !file}>
                {match ? 'Share coverage' : 'Review coverage'}
              </Button>
            )}
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
