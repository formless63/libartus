/**
 * OPFS-backed {@link FileStore} (M2-10/M2-11, SPEC §7.2).
 *
 * Stores downloaded book bytes in the Origin Private File System via
 * `navigator.storage.getDirectory()`. Kept separate from `fileStore.ts` so the
 * pure contract + fake stay importable in vitest: this module only touches OPFS
 * inside its methods (construction is inert), and — like `opfsExec` — real OPFS
 * cannot run in the Node/happy-dom test env, so the flows are tested against
 * `MemoryFileStore` instead. OPFS-backed persistence needs the same COOP/COEP
 * isolation as the SQLite driver (already configured, M2-2).
 *
 * Keys are `/`-separated paths (e.g. `books/<id>.epub`); each segment but the
 * last is a subdirectory, created on write.
 */

import type { FileStore } from "./fileStore.js";

/** Root subdirectory under OPFS for all Libartus file blobs. */
const ROOT_DIR = "libartus-files";

async function root(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory();
}

/** Resolve the directory holding `key`, creating segments when `create`. */
async function dirFor(
  key: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; name: string } | undefined> {
  const segments = key.split("/").filter(Boolean);
  const name = segments.pop();
  if (!name) return undefined;
  let dir = await (await root()).getDirectoryHandle(ROOT_DIR, { create });
  for (const segment of segments) {
    dir = await dir.getDirectoryHandle(segment, { create });
  }
  return { dir, name };
}

/** True for a "not found" DOM exception, so misses read as `undefined`. */
function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}

export function opfsFileStore(): FileStore {
  return {
    async write(key, data) {
      const target = await dirFor(key, true);
      if (!target) throw new Error(`invalid file key: ${key}`);
      const handle = await target.dir.getFileHandle(target.name, {
        create: true,
      });
      const writable = await handle.createWritable();
      try {
        await writable.write(data);
      } finally {
        await writable.close();
      }
    },

    async read(key) {
      try {
        const target = await dirFor(key, false);
        if (!target) return undefined;
        const handle = await target.dir.getFileHandle(target.name);
        return await handle.getFile();
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async size(key) {
      try {
        const target = await dirFor(key, false);
        if (!target) return undefined;
        const handle = await target.dir.getFileHandle(target.name);
        return (await handle.getFile()).size;
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async delete(key) {
      try {
        const target = await dirFor(key, false);
        if (!target) return;
        await target.dir.removeEntry(target.name);
      } catch (error) {
        if (isNotFound(error)) return;
        throw error;
      }
    },
  };
}
