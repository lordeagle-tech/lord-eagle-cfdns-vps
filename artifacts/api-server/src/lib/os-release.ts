export interface OsIdentification {
  os: string;
  osId: string | null;
  osLike: string | null;
  osVersion: string | null;
  osCodename: string | null;
}

function parseValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed.at(-1) === trimmed[0]) {
    return trimmed.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  }
  return trimmed;
}

export function identifyOs(release: string, fallback: string): OsIdentification {
  const values: Record<string, string> = {};
  for (const line of release.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]] = parseValue(match[2]);
  }

  const os = values.PRETTY_NAME || [values.NAME, values.VERSION].filter(Boolean).join(" ") || fallback.trim() || "Unknown OS";
  return {
    os,
    osId: values.ID?.toLowerCase() || null,
    osLike: values.ID_LIKE?.toLowerCase() || null,
    osVersion: values.VERSION_ID || null,
    osCodename: values.VERSION_CODENAME || values.UBUNTU_CODENAME || null,
  };
}
