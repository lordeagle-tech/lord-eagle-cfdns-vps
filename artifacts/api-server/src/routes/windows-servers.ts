import { Router } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { audit } from "../security/audit";
import { createGuacamoleAuthData } from "../lib/guacamole-json-auth";

const router = Router();
const idSchema = z.object({ id: z.coerce.number().int().positive() });
const safeLine = (max: number, min = 0) => z.string().min(min).max(max).refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Control characters are not allowed");
const profileSchema = z.object({
  name: safeLine(191, 1),
  host: safeLine(255, 1),
  port: z.coerce.number().int().min(1).max(65535).default(3389),
  username: safeLine(191).optional(),
  windowsVersion: safeLine(191).optional(),
  edition: safeLine(191).optional(),
  build: safeLine(100).optional(),
  machineName: safeLine(191).optional(),
  role: safeLine(191).optional(),
  notes: z.string().max(4000).optional(),
});
const updateSchema = profileSchema.partial();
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

function owner(req: { user?: { id?: number } }): number {
  return Number(req.user?.id ?? 0);
}

async function findProfile(id: number, ownerId: number): Promise<any | null> {
  const [rows] = await pool.query<any[]>(
    `SELECT id, name, host, port, username, windows_version AS windowsVersion,
      edition, build, machine_name AS machineName, server_role AS role, notes,
      created_at AS createdAt, updated_at AS updatedAt
     FROM windows_servers WHERE id=? AND owner_id=? LIMIT 1`,
    [id, ownerId],
  );
  return rows[0] ?? null;
}

router.get("/windows-servers", async (req, res) => {
  const [rows] = await pool.query<any[]>(
    `SELECT id, name, host, port, username, windows_version AS windowsVersion,
      edition, build, machine_name AS machineName, server_role AS role, notes,
      created_at AS createdAt, updated_at AS updatedAt
     FROM windows_servers WHERE owner_id=? ORDER BY created_at`,
    [owner(req)],
  );
  res.json(rows);
});

router.post("/windows-servers/:id/desktop", async (req, res) => {
  const parsed = idSchema.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid Windows server id" }); return; }
  const profile = await findProfile(parsed.data.id, owner(req));
  if (!profile) { res.status(404).json({ error: "Windows server not found" }); return; }

  const secret = process.env.GUACAMOLE_JSON_SECRET_KEY;
  if (!secret) {
    res.status(503).json({ error: "The browser desktop gateway is not configured on this server." });
    return;
  }

  try {
    const data = createGuacamoleAuthData(profile, owner(req), secret);
    await audit(req, "windows_server.desktop", "windows_server", profile.id, "success");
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
  const [result] = await pool.execute<any>(
    `INSERT INTO windows_servers
      (owner_id, name, host, port, username, windows_version, edition, build, machine_name, server_role, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [owner(req), data.name, data.host, data.port, data.username ?? null, data.windowsVersion ?? null,
      data.edition ?? null, data.build ?? null, data.machineName ?? null, data.role ?? null, data.notes ?? null],
  );
  const id = Number((result as any).insertId);
  const profile = await findProfile(id, owner(req));
  await audit(req, "windows_server.create", "windows_server", id, "success", { name: data.name, host: data.host });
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

  const entries = Object.entries(parsedBody.data).filter(([key]) => fields[key]);
  if (entries.length === 0) { res.status(400).json({ error: "No changes supplied" }); return; }
  const assignments = entries.map(([key]) => `${fields[key]}=?`);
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
