import { connect, isIP } from "node:net";
import { Router } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { audit } from "../security/audit";
import { createGuacamoleAuthData } from "../lib/guacamole-json-auth";
import { decryptSecret, encryptSecret } from "../security/crypto";
import { deriveServerName, normalizeHost, probeRdpHost } from "../lib/rdp-probe";

const router = Router();
const idSchema = z.object({ id: z.coerce.number().int().positive() });
const safeLine = (max: number, min = 0) => z.string().min(min).max(max).refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Control characters are not allowed");
function validHost(value: string): boolean {
  if (isIP(value) !== 0) return true;
  return /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(value);
}
const hostSchema = safeLine(255, 1)
  .transform(normalizeHost)
  .refine(validHost, "Enter a valid hostname, IPv4, or IPv6 address");
const profileSchema = z.object({
  name: safeLine(191, 1).optional(),
  host: hostSchema,
  port: z.coerce.number().int().min(1).max(65535).default(3389),
  username: safeLine(191).optional(),
  password: z.string().max(512).optional(),
  windowsVersion: safeLine(191).optional(),
  edition: safeLine(191).optional(),
  build: safeLine(100).optional(),
  machineName: safeLine(191).optional(),
  role: safeLine(191).optional(),
  notes: z.string().max(4000).optional(),
});
const updateSchema = profileSchema.partial();
const detectSchema = z.object({
  host: hostSchema,
  port: z.coerce.number().int().min(1).max(65535).default(3389),
});
const fields: Record<string, string> = {
  name: "name",
  host: "host",
  port: "port",
  username: "username",
  windowsVersion: "windows_version",
  edition: "edition",
  build: "build",
  machineName: "machine_name",
  role: "server_role",
  notes: "notes",
};

const PROFILE_COLUMNS = `id, name, host, port, username, windows_version AS windowsVersion,
  edition, build, machine_name AS machineName, server_role AS role, notes,
  created_at AS createdAt, updated_at AS updatedAt`;

type ProfileRow = {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string | null;
  windowsVersion?: string | null;
  edition?: string | null;
  build?: string | null;
  machineName?: string | null;
  role?: string | null;
  notes?: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
  password_encrypted?: string | null;
};

function owner(req: { user?: { id?: number } }): number {
  return Number(req.user?.id ?? 0);
}

function publicProfile(row: ProfileRow) {
  const { password_encrypted, ...rest } = row;
  return { ...rest, hasPassword: Boolean(password_encrypted) };
}

function encryptPassword(password: string | undefined): string | null {
  if (password === undefined || password === "") return null;
  return encryptSecret(password);
}

async function findProfileRow(id: number, ownerId: number): Promise<ProfileRow | null> {
  const [rows] = await pool.query<any[]>(
    `SELECT ${PROFILE_COLUMNS}, password_encrypted
     FROM windows_servers WHERE id=? AND owner_id=? LIMIT 1`,
    [id, ownerId],
  );
  return rows[0] ?? null;
}

async function findProfile(id: number, ownerId: number) {
  const row = await findProfileRow(id, ownerId);
  return row ? publicProfile(row) : null;
}

function probeTcp(host: string, port: number): Promise<{ reachable: boolean; error: string | null }> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let finished = false;
    const finish = (reachable: boolean, error: string | null) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve({ reachable, error });
    };
    socket.setTimeout(5000);
    socket.once("connect", () => finish(true, null));
    socket.once("timeout", () => finish(false, "Connection timed out after 5 seconds."));
    socket.once("error", (error) => finish(false, error.message));
  });
}

router.get("/windows-servers/gateway-status", (_req, res) => {
  res.json({ configured: Boolean(process.env.GUACAMOLE_JSON_SECRET_KEY) });
});


router.get("/windows-servers", async (req, res) => {
  const [rows] = await pool.query<any[]>(
    `SELECT ${PROFILE_COLUMNS}, (password_encrypted IS NOT NULL) AS hasPassword
     FROM windows_servers WHERE owner_id=? ORDER BY created_at`,
    [owner(req)],
  );
  res.json(rows.map((row) => ({ ...row, hasPassword: Boolean(row.hasPassword) })));
});

router.post("/windows-servers/detect", async (req, res) => {
  const parsed = detectSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Enter a valid hostname or IP address." }); return; }

  try {
    const result = await probeRdpHost(normalizeHost(parsed.data.host), parsed.data.port);
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not check the Windows host." });
  }
});

router.post("/windows-servers/:id/test", async (req, res) => {
  const parsed = idSchema.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid Windows server id" }); return; }
  const profile = await findProfile(parsed.data.id, owner(req));
  if (!profile) { res.status(404).json({ error: "Windows server not found" }); return; }
  const result = await probeTcp(String(profile.host), Number(profile.port));
  await audit(req, "windows_server.test", "windows_server", profile.id, result.reachable ? "success" : "failed", { host: profile.host, port: profile.port });
  res.json({ reachable: result.reachable, host: profile.host, port: profile.port, error: result.error });
});

router.post("/windows-servers/:id/desktop", async (req, res) => {
  const parsed = idSchema.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid Windows server id" }); return; }
  const profile = await findProfileRow(parsed.data.id, owner(req));
  if (!profile) { res.status(404).json({ error: "Windows server not found" }); return; }

  const secret = process.env.GUACAMOLE_JSON_SECRET_KEY;
  if (!secret) {
    res.status(503).json({ error: "The browser desktop gateway is not configured on this server." });
    return;
  }

  try {
    const password = decryptSecret(profile.password_encrypted as string | null | undefined);
    const data = createGuacamoleAuthData({
      name: String(profile.name),
      host: String(profile.host),
      port: Number(profile.port),
      username: profile.username as string | null,
      password,
    }, owner(req), secret);
    await audit(req, "windows_server.desktop", "windows_server", Number(profile.id), "success");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.json({ url: `/guacamole/?data=${encodeURIComponent(data)}` });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Could not create a desktop session." });
  }
});

router.post("/windows-servers", async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const data = parsed.data;
  const host = normalizeHost(data.host);
  const name = data.name?.trim() || deriveServerName(host);

  let passwordEncrypted: string | null;
  try {
    passwordEncrypted = encryptPassword(data.password);
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Credential encryption is not configured." });
    return;
  }

  const [result] = await pool.execute<any>(
    `INSERT INTO windows_servers
      (owner_id, name, host, port, username, password_encrypted, windows_version, edition, build, machine_name, server_role, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [owner(req), name, host, data.port, data.username ?? null, passwordEncrypted, data.windowsVersion ?? null,
      data.edition ?? null, data.build ?? null, data.machineName ?? null, data.role ?? null, data.notes ?? null],
  );
  const id = Number((result as any).insertId);
  const profile = await findProfile(id, owner(req));
  await audit(req, "windows_server.create", "windows_server", id, "success", { name, host });
  res.status(201).json(profile);
});

router.get("/windows-servers/:id", async (req, res) => {
  const parsed = idSchema.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid Windows server id" }); return; }
  const profile = await findProfile(parsed.data.id, owner(req));
  if (!profile) { res.status(404).json({ error: "Windows server not found" }); return; }
  res.json(profile);
});

router.patch("/windows-servers/:id", async (req, res) => {
  const parsedId = idSchema.safeParse(req.params);
  const parsedBody = updateSchema.safeParse(req.body);
  if (!parsedId.success || !parsedBody.success) { res.status(400).json({ error: "Invalid Windows server update" }); return; }
  const existing = await findProfile(parsedId.data.id, owner(req));
  if (!existing) { res.status(404).json({ error: "Windows server not found" }); return; }

  const { password, ...rest } = parsedBody.data;
  if (rest.host !== undefined) rest.host = normalizeHost(rest.host);
  const entries: [string, string | number | null][] = Object.entries(rest).filter(([key, value]) => fields[key] && value !== undefined);
  if (entries.length === 0 && password === undefined) { res.status(400).json({ error: "No changes supplied" }); return; }
  if (password !== undefined) {
    try {
      entries.push(["password_encrypted", password === "" ? null : encryptSecret(password)]);
    } catch (error) {
      res.status(503).json({ error: error instanceof Error ? error.message : "Credential encryption is not configured." });
      return;
    }
  }

  const assignments = entries.map(([key]) => `${key === "password_encrypted" ? key : fields[key]}=?`);
  const values = entries.map(([, value]) => value ?? null);
  values.push(parsedId.data.id, owner(req));
  await pool.execute(
    `UPDATE windows_servers SET ${assignments.join(", ")}, updated_at=CURRENT_TIMESTAMP WHERE id=? AND owner_id=?`,
    values,
  );
  const profile = await findProfile(parsedId.data.id, owner(req));
  await audit(req, "windows_server.update", "windows_server", parsedId.data.id, "success", { fields: entries.map(([key]) => key) });
  res.json(profile);
});

router.delete("/windows-servers/:id", async (req, res) => {
  const parsed = idSchema.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid Windows server id" }); return; }
  const [result] = await pool.execute<any>(
    `DELETE FROM windows_servers WHERE id=? AND owner_id=?`,
    [parsed.data.id, owner(req)],
  );
  if (!(result as any).affectedRows) { res.status(404).json({ error: "Windows server not found" }); return; }
  await audit(req, "windows_server.delete", "windows_server", parsed.data.id, "success");
  res.sendStatus(204);
});

export default router;
