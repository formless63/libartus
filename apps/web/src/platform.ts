/**
 * Web platform singletons (M2-9..M2-11): the connectors `HttpClient` and the
 * OPFS `FileStore` the source/browse/download/storage flows share. Constructing
 * both is inert (no network, no OPFS touched until a method runs), so importing
 * this is test-safe; the heavy work happens lazily inside their methods.
 */

import type { HttpClient } from "@endpaper/connectors";
import { createWebHttpClient } from "./connectors/webHttpClient.js";
import type { FileStore } from "./storage/fileStore.js";
import { opfsFileStore } from "./storage/opfsFileStore.js";

let httpClient: HttpClient | undefined;
let fileStore: FileStore | undefined;

/** The shared web `HttpClient` (dev-proxy rewrite active in dev). */
export function webHttpClient(): HttpClient {
  httpClient ??= createWebHttpClient();
  return httpClient;
}

/** The shared OPFS-backed `FileStore` for downloaded book bytes. */
export function webFileStore(): FileStore {
  fileStore ??= opfsFileStore();
  return fileStore;
}
