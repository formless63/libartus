/**
 * SSRF guards for the authenticated proxy (SPEC §7.3, §10.4 — normative).
 *
 * The proxy exists so the *web* client holds zero credentials: it forwards a
 * request to a configured book server and injects the stored server-side creds.
 * That makes the server a confused-deputy target, so every hop is validated:
 *
 *  1. Only explicitly-configured source base URLs are reachable (enforced by
 *     the caller: an unknown `:sourceId` never produces a target here).
 *  2. The target host is DNS-resolved and every resolved address is classified;
 *     loopback / link-local / private / CGNAT / ULA addresses are rejected
 *     UNLESS the source was admin-configured as private (`allowPrivate`) — a
 *     self-hosted Kavita on 127.0.0.1 or a 192.168/tailnet host is legitimate.
 *  3. Cloud metadata addresses (169.254.169.254 and friends) are rejected
 *     ALWAYS, even for a private source — nothing legitimate lives there and it
 *     is the canonical SSRF escalation target.
 *  4. Redirects are never followed off the configured origin (handled by the
 *     proxy handler, which re-runs {@link assertHostAllowed} on each hop).
 *
 * DNS resolution is injected (`ResolveHost`) so tests exercise every branch
 * without touching the network.
 *
 * RECORDED RISK — DNS-rebinding TOCTOU (audit F1, deferred to hardening task
 * P-10): this guard resolves+classifies the host, then the proxy handler issues
 * a SEPARATE `fetch`, which resolves the host AGAIN. A hostile authoritative DNS
 * server can answer the check with a public address and the fetch with an
 * internal one (short-TTL rebinding), slipping past classification. Closing this
 * requires pinning the checked IP into the actual connection (a custom
 * dispatcher/lookup that hands `fetch` the exact validated address) — a larger
 * change tracked separately as P-10, deliberately NOT fixed here.
 */

import { isIP } from "node:net";

/** How a resolved IP is categorised for the guard. */
export type IpClass =
  | "public"
  | "loopback"
  | "linklocal"
  | "private"
  | "metadata";

/** Resolve a hostname to its IP addresses. A bare IP literal resolves to itself. */
export type ResolveHost = (host: string) => Promise<string[]>;

/** Raised when a target is refused by the SSRF policy. Carries a stable reason. */
export class SsrfError extends Error {
  constructor(
    message: string,
    readonly reason:
      | "unresolvable"
      | "blocked-address"
      | "metadata"
      | "redirect-off-origin"
      | "bad-scheme",
  ) {
    super(message);
    this.name = "SsrfError";
  }
}

/** Well-known cloud metadata endpoints — blocked unconditionally. */
const METADATA_IPS = new Set<string>([
  "169.254.169.254", // AWS / GCP / Azure / DigitalOcean IMDS
  "100.100.100.200", // Alibaba Cloud
  "fd00:ec2::254", // AWS IMDSv2 over IPv6
]);

/** Strip an IPv4-mapped IPv6 prefix (`::ffff:127.0.0.1` -> `127.0.0.1`). */
function unmapV4(addr: string): string {
  const lower = addr.toLowerCase();
  const m = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return m?.[1] ?? addr;
}

/** Classify an IP literal into an {@link IpClass}. Unknown/garbage -> "public". */
export function classifyIp(raw: string): IpClass {
  const addr = unmapV4(raw);
  if (METADATA_IPS.has(addr.toLowerCase())) return "metadata";

  const kind = isIP(addr);
  if (kind === 4) {
    const octets = addr.split(".").map((n) => Number.parseInt(n, 10));
    const [a = 0, b = 0] = octets;
    if (a === 127) return "loopback"; // 127.0.0.0/8
    if (a === 169 && b === 254) return "linklocal"; // 169.254.0.0/16
    if (a === 10) return "private"; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return "private"; // 172.16.0.0/12
    if (a === 192 && b === 168) return "private"; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return "private"; // 100.64.0.0/10 CGNAT (tailnet)
    if (a === 0) return "loopback"; // 0.0.0.0/8 — "this host"
    return "public";
  }
  if (kind === 6) {
    const v6 = addr.toLowerCase();
    if (v6 === "::1" || v6 === "::") return "loopback";
    if (
      v6.startsWith("fe8") ||
      v6.startsWith("fe9") ||
      v6.startsWith("fea") ||
      v6.startsWith("feb")
    )
      return "linklocal"; // fe80::/10
    // fc00::/7 unique-local (fc.. / fd..)
    if (v6.startsWith("fc") || v6.startsWith("fd")) return "private";
    return "public";
  }
  // Not a parseable IP — treat conservatively as public (the resolver only
  // ever hands us real addresses; a hostname never reaches here).
  return "public";
}

/**
 * Resolve `host` and assert every address is permitted by the policy. Throws
 * {@link SsrfError} on the first offending address.
 */
export async function assertHostAllowed(
  host: string,
  allowPrivate: boolean,
  resolveHost: ResolveHost,
): Promise<void> {
  const addrs = isIP(host) ? [host] : await resolveHost(host);
  if (addrs.length === 0) {
    throw new SsrfError(`cannot resolve host: ${host}`, "unresolvable");
  }
  for (const addr of addrs) {
    const cls = classifyIp(addr);
    if (cls === "metadata") {
      throw new SsrfError(`blocked metadata address: ${addr}`, "metadata");
    }
    if (cls !== "public" && !allowPrivate) {
      throw new SsrfError(
        `blocked ${cls} address ${addr} (source is not admin-configured as private)`,
        "blocked-address",
      );
    }
  }
}
