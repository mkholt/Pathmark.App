import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  recoverGpsExport,
  GpsExportError,
  gpsExportFailureMessage,
} from '../apps/mobile/src/gps/export-recovery.ts';
import type { ExportRecoveryPort, TransferFile } from '../apps/mobile/src/gps/export-recovery.ts';
function file(initial: Uint8Array, readChunk = 65536) {
  let bytes = new Uint8Array(initial),
    reads = 0,
    writes = 0,
    closes = 0;
  const value: TransferFile = {
    openRead: () => {
      let offset = 0;
      return {
        readBytes: async (length: number) => {
          reads++;
          const result = bytes.slice(offset, offset + Math.min(length, readChunk));
          offset += result.length;
          return result;
        },
        writeBytes: async () => {
          throw Error('Read only');
        },
        close: () => {
          closes++;
        },
      };
    },
    openWrite: () => {
      let offset = 0;
      return {
        readBytes: async () => {
          throw Error('Write only');
        },
        writeBytes: async (part: Uint8Array) => {
          writes++;
          const next = new Uint8Array(offset + part.length);
          next.set(bytes.subarray(0, offset));
          next.set(part, offset);
          bytes = next;
          offset += part.length;
        },
        close: () => {
          closes++;
        },
      };
    },
  };
  return {
    value,
    get bytes() {
      return bytes;
    },
    get reads() {
      return reads;
    },
    get writes() {
      return writes;
    },
    get closes() {
      return closes;
    },
  };
}
function fixture() {
  const data = new Uint8Array(150000);
  for (let n = 0; n < data.length; n++) data[n] = n % 127;
  const source = file(data),
    target = file(new Uint8Array(), 333);
  let retained = true,
    created = 0;
  const port: ExportRecoveryPort = {
    prepare: async () => source.value,
    chooseFolder: async () => ({}),
    createDestination: async () => {
      created++;
      return target.value;
    },
    discardRecoveryCopy: () => {
      retained = false;
    },
  };
  return {
    data,
    source,
    target,
    port,
    get retained() {
      return retained;
    },
    get created() {
      return created;
    },
  };
}
test('GPS recovery writes fresh destination directly with bounded pages and verifies every byte including short provider reads', async () => {
  const f = fixture();
  assert.equal(await recoverGpsExport(f.port), true);
  assert.deepEqual(f.target.bytes, f.data);
  assert.equal(f.target.writes, 3);
  assert.ok(f.target.reads > 3);
  assert.equal(f.retained, false);
  assert.equal(f.source.closes, 2);
  assert.equal(f.target.closes, 2);
});
test('picker cancellation and destination creation failure retain complete private copy and never remove SQLite recordings', async () => {
  const f = fixture();
  f.port.chooseFolder = async () => null;
  assert.equal(await recoverGpsExport(f.port), false);
  assert.equal(f.retained, true);
  assert.equal(f.created, 0);
  f.port.chooseFolder = async () => ({});
  f.port.createDestination = async () => {
    throw Error('secret-provider-uri');
  };
  await assert.rejects(
    () => recoverGpsExport(f.port),
    (e: unknown) => e instanceof GpsExportError && e.stage === 'create-file' && e.recoveryCopy,
  );
  assert.equal(f.retained, true);
});
test('write/close/read-back failures report bounded stages and preserve recovery file', async () => {
  for (const failure of ['write', 'close', 'verify']) {
    const f = fixture();
    const base = f.target.value;
    f.port.createDestination = async () => ({
      openRead:
        failure === 'verify' ? () => file(new Uint8Array([99])).value.openRead() : base.openRead,
      openWrite: () => {
        const handle = base.openWrite();
        return {
          ...handle,
          writeBytes:
            failure === 'write'
              ? async () => {
                  throw Error('private location payload');
                }
              : handle.writeBytes,
          close:
            failure === 'close'
              ? () => {
                  handle.close();
                  throw Error('secret-content-uri');
                }
              : handle.close,
        };
      },
    });
    await assert.rejects(
      () => recoverGpsExport(f.port),
      (e: unknown) =>
        e instanceof GpsExportError &&
        e.stage === (failure === 'verify' ? 'verify-file' : 'write-file'),
    );
    assert.equal(f.retained, true);
  }
});
test('extra destination bytes are rejected and cleanup failure cannot hide a verified export', async () => {
  const f = fixture();
  let reading = false;
  f.port.createDestination = async () => ({
    openWrite: f.target.value.openWrite,
    openRead: () => {
      const extra = new Uint8Array(f.data.length + 1);
      extra.set(f.data);
      reading = true;
      return file(extra).value.openRead();
    },
  });
  await assert.rejects(() => recoverGpsExport(f.port), GpsExportError);
  assert.equal(reading, true);
  assert.equal(f.retained, true);
  const good = fixture();
  good.port.discardRecoveryCopy = () => {
    throw Error('cleanup');
  };
  assert.equal(await recoverGpsExport(good.port), true);
  assert.deepEqual(good.target.bytes, good.data);
});
test('prepare failure creates no external file and raw exception text never leaks into safe UI messages', async () => {
  const f = fixture();
  f.port.prepare = async () => {
    throw Error('latitude=private content://secret');
  };
  await assert.rejects(
    () => recoverGpsExport(f.port),
    (e: unknown) => {
      assert.ok(e instanceof GpsExportError);
      assert.equal(e.stage, 'prepare');
      assert.ok(!gpsExportFailureMessage(e).includes('latitude'));
      assert.ok(!gpsExportFailureMessage(e).includes('content://'));
      return true;
    },
  );
  assert.equal(f.created, 0);
  assert.match(gpsExportFailureMessage(Error('private gps')), /SQLite recording is unchanged/);
});
test('installed SAF overwrite path deletes existing document; recovery does not use it or alter recording database', () => {
  const native = readFileSync(
    new URL(
      '../node_modules/expo-file-system/android/src/main/java/expo/modules/filesystem/fsops/CopyMoveStrategy.kt',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(
    native,
    /if \(!spec.isDirectory\) \{[\s\S]*?file.deleteRecursively\(\)[\s\S]*?DestinationSink.SAF\(spec, file, isContainer = false\)/,
  );
  const adapter = readFileSync(
    new URL('../apps/mobile/src/gps/export.ts', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    adapter,
    /\.copy\(|\.delete\(\).*target|\.delete\(walkId\)|CREATE TABLE|ALTER TABLE/,
  );
  assert.match(adapter, /Paths.document/);
  assert.match(adapter, /recoverGpsExport/);
  const component = readFileSync(
    new URL('../apps/mobile/src/components/gps-recordings.tsx', import.meta.url),
    'utf8',
  );
  assert.match(component, /gpsExportFailureMessage\(error\)/);
});
