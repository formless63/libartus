/** SPEC §5.2 sandbox invariants: iframe attribute, content CSP, blob-only delivery. */

export {
  findUnsandboxedIframes,
  hardenIframe,
  installSandboxGuard,
  isSandboxGuarded,
} from "./iframe-guard.js";
export {
  assertNoInternalSubset,
  CONTENT_SANDBOX,
  type ContentPolicyOptions,
  contentSecurityPolicy,
  guardedContentType,
  injectContentSecurityPolicy,
  isContentSandbox,
  LOCAL_ONLY_CSP,
  REMOTE_ALLOWED_CSP,
} from "./policy.js";
export { guardBookResources, toGuardedContentUrl } from "./resources.js";
