export type ExportStage =
  'prepare' | 'choose-folder' | 'create-file' | 'write-file' | 'verify-file';
export class GpsExportError extends Error {
  readonly stage: ExportStage;
  readonly recoveryCopy: boolean;
  constructor(stage: ExportStage, recoveryCopy: boolean) {
    super(`GPS export failed at ${stage}.`);
    this.stage = stage;
    this.recoveryCopy = recoveryCopy;
  }
}
export interface TransferHandle {
  readBytes(length: number): Promise<Uint8Array>;
  writeBytes(bytes: Uint8Array): Promise<void>;
  close(): void;
}
export interface TransferFile {
  openRead(): TransferHandle;
  openWrite(): TransferHandle;
}
export interface ExportRecoveryPort {
  prepare(): Promise<TransferFile>;
  chooseFolder(): Promise<unknown | null>;
  createDestination(folder: unknown): Promise<TransferFile>;
  discardRecoveryCopy(): void;
}
const PAGE_BYTES = 65536;
async function readExactlyOrEnd(handle: TransferHandle, count: number): Promise<Uint8Array> {
  const result = new Uint8Array(count);
  let length = 0;
  while (length < count) {
    const next = await handle.readBytes(count - length);
    if (!next.length) break;
    result.set(next, length);
    length += next.length;
  }
  return result.subarray(0, length);
}
/** No overwrite/copy API: SAF overwrite can delete an already-created document. */
export async function recoverGpsExport(port: ExportRecoveryPort): Promise<boolean> {
  let stage: ExportStage = 'prepare',
    recoveryCopy = false;
  try {
    const source = await port.prepare();
    recoveryCopy = true;
    stage = 'choose-folder';
    const folder = await port.chooseFolder();
    if (folder === null) return false;
    stage = 'create-file';
    const target = await port.createDestination(folder);
    stage = 'write-file';
    const reader = source.openRead();
    try {
      const writer = target.openWrite();
      try {
        while (true) {
          const bytes = await reader.readBytes(PAGE_BYTES);
          if (!bytes.length) break;
          await writer.writeBytes(bytes);
        }
      } finally {
        writer.close();
      }
    } finally {
      reader.close();
    }
    stage = 'verify-file';
    const original = source.openRead();
    try {
      const exported = target.openRead();
      try {
        while (true) {
          const expected = await original.readBytes(PAGE_BYTES);
          if (!expected.length) {
            if ((await exported.readBytes(1)).length) throw new Error('Extra exported bytes');
            break;
          }
          const actual = await readExactlyOrEnd(exported, expected.length);
          if (
            actual.length !== expected.length ||
            actual.some((byte, index) => byte !== expected[index])
          )
            throw new Error('Export read-back mismatch');
        }
      } finally {
        exported.close();
      }
    } finally {
      original.close();
    }
    // Cleanup failure must not turn a byte-verified export into "export failed".
    try {
      port.discardRecoveryCopy();
    } catch {
      /* Private duplicate, source SQLite still intact. */
    }
    return true;
  } catch {
    // Never propagate arbitrary native messages, URIs, paths, coordinates or credentials.
    throw new GpsExportError(stage, recoveryCopy);
  }
}
export function gpsExportFailureMessage(error: unknown): string {
  if (!(error instanceof GpsExportError))
    return 'GPS export failed. SQLite recording is unchanged.';
  const stage = {
    prepare: 'reading SQLite or preparing the private file',
    'choose-folder': 'opening the folder picker',
    'create-file': 'creating the destination file',
    'write-file': 'writing the destination file',
    'verify-file': 'reading back and verifying the destination file',
  }[error.stage];
  return `GPS export failed while ${stage}. SQLite recording is unchanged.${error.recoveryCopy ? ' A complete private recovery copy is retained. Retry with a local folder.' : ' Do not delete the recording.'}`;
}
