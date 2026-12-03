import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";

export interface RdpProbeResult {
  host: string;
  port: number;
  addresses: string[];
  reachable: boolean;
  reverseDns: string | null;
  suggestedName: string;
  certificateName: string | null;
  warning: string | null;
}

export function normalizeHost(input: string): string {
  let host = input.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    try { host = new URL(host).hostname; } catch { /* keep the original value */ }
  }
  host = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host;
}

export function deriveServerName(host: string): string {
  const base = host
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/[-_.]{2,}/g, "-")
    .slice(0, 120);
  return base || "windows-server";
}

function tcpReachable(host: string, port: number, timeout = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (reachable: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeout);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

interface CertificateResult {
  commonName: string | null;
  dnsNames: string[];
}

function readCertificate(host: string, port: number, timeout = 2000): Promise<CertificateResult | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: CertificateResult | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    const socket = tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false }, () => {
      const certificate = socket.getPeerCertificate();
      if (!certificate || Object.keys(certificate).length === 0) return finish(null);
      const commonName = typeof certificate.subject?.CN === "string" ? certificate.subject.CN : null;
      const dnsNames = (certificate.subjectaltname ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.startsWith("DNS:"))
        .map((part) => part.slice(4));
      finish({ commonName, dnsNames });
    });
    socket.setTimeout(timeout);
    socket.once("timeout", () => finish(null));
    socket.once("error", () => finish(null));
  });
}

export async function probeRdpHost(rawHost: string, rawPort = 3389): Promise<RdpProbeResult> {
  const host = normalizeHost(rawHost);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 3389;
  const warnings: string[] = [];

  if (!host) throw new Error("Enter a hostname or IP address.");
  if (host.length > 255) throw new Error("Hostname is too long.");

  let addresses: string[] = [];
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    addresses = records.map((record) => record.address);
  } catch {
    warnings.push("The hostname could not be resolved from this server.");
  }

  let reverseDns: string | null = null;
  if (addresses.length > 0) {
    try {
      const names = await dns.reverse(addresses[0]);
      reverseDns = names[0] ?? null;
    } catch { /* reverse DNS is optional */ }
  }

  const reachable = await tcpReachable(host, port);
  if (!reachable) warnings.push(`Port ${port} is not reachable from this server. Check the Windows firewall and the cloud security group.`);

  let certificateName: string | null = null;
  if (reachable && (port === 3389 || port === 3390)) {
    const certificate = await readCertificate(host, port);
    if (certificate) {
      const preferred = certificate.dnsNames.find((name) => !name.startsWith("*."));
      certificateName = preferred ?? certificate.commonName ?? certificate.dnsNames[0] ?? null;
    }
  }

  const reverseLabel = reverseDns?.split(".")[0]?.trim();
  const suggestedName = deriveServerName(reverseLabel || host);

  return {
    host,
    port,
    addresses,
    reachable,
    reverseDns,
    suggestedName,
    certificateName,
    warning: warnings.length > 0 ? warnings.join(" ") : null,
  };
}
