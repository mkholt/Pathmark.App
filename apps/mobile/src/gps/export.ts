import { jsonlBytes } from '@/gps/encoding';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { getGpsStore } from '@/tracking-store';
import { recoverGpsExport } from '@/gps/export-recovery';
import type { TransferFile } from '@/gps/export-recovery';
let exporting = false;
function transfer(file: File): TransferFile {
  return {
    openRead: () => file.open(FileMode.ReadOnly),
    openWrite: () => file.open(FileMode.WriteOnly),
  };
}
/** Recovery works on existing SQLite rows; no database migration/deletion or replacement. */
export async function exportGpsRecording(walkId: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(walkId)) throw new Error('Invalid recording ID');
  if (exporting) throw new Error('Another GPS export is already running');
  exporting = true;
  const recoveryDirectory = new Directory(Paths.document, 'gps-export-recovery');
  const temporary = new File(recoveryDirectory, `pathmark-gps-${walkId}-${Date.now()}.jsonl`);
  try {
    return await recoverGpsExport({
      prepare: async () => {
        recoveryDirectory.create({ intermediates: true, idempotent: true });
        // A new derived file: retries do not destroy an earlier complete recovery copy.
        temporary.create();
        const handle = temporary.open(FileMode.WriteOnly);
        try {
          await (
            await getGpsStore()
          ).exportLines(walkId, async (line) => {
            await handle.writeBytes(jsonlBytes(line));
          });
        } finally {
          handle.close();
        }
        return transfer(temporary);
      },
      chooseFolder: async () => {
        try {
          return await Directory.pickDirectoryAsync();
        } catch {
          return null;
        }
      },
      createDestination: async (folder) => {
        const destination = folder as Directory;
        // A new provider document is written directly; never delete/recreate its URI.
        return transfer(
          destination.createFile(
            `pathmark-gps-${walkId}-${Date.now()}.jsonl`,
            'application/x-ndjson',
          ),
        );
      },
      discardRecoveryCopy: () => {
        if (temporary.exists) temporary.delete();
      },
    });
  } finally {
    exporting = false;
  }
}
