import { Router, type Response } from "express";
import { execSync, exec, execFileSync, spawn } from "child_process";
import os from "os";
import fs from "fs";
import path from "path";
import { parseListeningPorts } from "../lib/ports";
import {
  formatPm2Process,
  isPm2Installed,
  listPm2Processes,
  pm2Command,
  pm2Context,
  pm2Invocation,
  pm2ProcessCwd,
  readPm2LogFile,
  readPm2Logs,
  runPm2Action,
  type Pm2RawProcess,
} from "../lib/pm2";

const router = Router();

function run(cmd: string, fallback = ""): string {
  try { return execSync(cmd, { timeout: 5000, encoding: "utf8" }).trim(); }
  catch { return fallback; }
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(" ");
}

router.get("/system/ports", (_req, res) => {
  try {
    const output = execFileSync("ss", ["-H", "-lntup"], {
      timeout: 7000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({
      server: { hostname: os.hostname(), scope: "local" },
      ports: parseListeningPorts(output),
      scannedAt: new Date().toISOString(),
      note: "These are listening sockets. A host, cloud-provider, or network firewall may still block external access; process names for other users may be hidden.",
    });
  } catch {
    res.status(503).json({ error: "Could not read socket status. This Linux host needs the `ss` utility installed." });
  }
});

router.get("/system/info", async (_req, res) => {
  try {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;

    const cpus = os.cpus();
    const loadAvg = os.loadavg();

    const diskRaw = run("df -h --output=source,fstype,size,used,avail,pcent,target 2>/dev/null | tail -n +2");
    const disk = diskRaw.split("\n").filter(Boolean).map((line) => {
      const parts = line.trim().split(/\s+/);
      return {
        source: parts[0] ?? "",
        fstype: parts[1] ?? "",
        size: parts[2] ?? "",
        used: parts[3] ?? "",
        avail: parts[4] ?? "",
        usePercent: parts[5] ?? "",
        mountedOn: parts[6] ?? "",
      };
    }).filter(d => !["tmpfs","devtmpfs","squashfs","overlay"].includes(d.fstype));

    const networkInterfaces: { name: string; address: string; family: string }[] = [];
    const nets = os.networkInterfaces();
    for (const [name, addrs] of Object.entries(nets)) {
      for (const addr of addrs ?? []) {
        if (!addr.internal) {
          networkInterfaces.push({ name, address: addr.address, family: addr.family });
        }
      }
    }

    const hostname = os.hostname();
    const osType = `${os.type()} ${os.release()}`;
    const kernel = run("uname -r");
    const uptimeSec = os.uptime();
    const uptime = formatUptime(uptimeSec);
    const arch = os.arch();
    const platform = os.platform();

    let osRelease = "";
    try {
      const rel = fs.readFileSync("/etc/os-release", "utf8");
      const match = rel.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
      if (match) osRelease = match[1];
    } catch { /* ignore */ }

    const loggedUsers = run("who | awk '{print $1}' | sort -u", "").split("\n").filter(Boolean);

    res.json({
      hostname,
      os: osRelease || osType,
      kernel,
      arch,
      platform,
      uptime,
      uptimeSeconds: uptimeSec,
      cpu: {
        model: cpus[0]?.model?.trim() ?? "Unknown",
        cores: cpus.length,
        loadAvg: { "1m": loadAvg[0].toFixed(2), "5m": loadAvg[1].toFixed(2), "15m": loadAvg[2].toFixed(2) },
      },
      memory: {
        total: totalMem,
        used: usedMem,
        free: freeMem,
        usagePercent: ((usedMem / totalMem) * 100).toFixed(1),
      },
      disk,
      network: networkInterfaces,
      loggedUsers,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: "Failed to get system info" });
  }
});

router.get("/system/pm2", async (_req, res) => {
  const installed = isPm2Installed();
  const { processes, error } = installed
    ? await listPm2Processes()
    : { processes: [], error: "PM2 command is not available to this service user" };

  res.setHeader("Cache-Control", "no-store");
  res.json({
    available: installed && !error,
    installed,
    context: pm2Context(),
    command: pm2Command(),
    home: process.env.PM2_HOME ?? null,
    error,
    processes: processes.map(formatPm2Process),
  });
});

router.get("/system/pm2/by-cwd", async (req, res) => {
  const cwd = req.query.path as string;
  if (!cwd) return res.status(400).json({ error: "path required" });
  const { processes, error } = await listPm2Processes();
  if (error) return res.json({ process: null });
  const proc = processes.find((p) => pm2ProcessCwd(p) === cwd);
  if (!proc) return res.json({ process: null });
  const env = (proc.pm2_env ?? {}) as Record<string, unknown>;
  res.json({
    process: {
      name: proc.name,
      id: proc.pm_id,
      out: (env.pm_out_log_path as string) || null,
      err: (env.pm_err_log_path as string) || null,
      cwd: (env.pm_cwd as string) || (env.cwd as string) || null,
    },
  });
});

router.get("/system/pm2/log-file", async (req, res) => {
  const file = String(req.query.path ?? "");
  const requestedLines = Number.parseInt(String(req.query.lines ?? "200"), 10);
  const lines = Number.isFinite(requestedLines) ? Math.max(25, Math.min(requestedLines, 500)) : 200;
  if (!file) return res.status(400).json({ error: "path required" });

  const { processes, error } = await listPm2Processes();
  if (error) return res.status(503).json({ error });

  const knownLogs = new Set<string>();
  for (const proc of processes) {
    const env = (proc.pm2_env ?? {}) as Record<string, unknown>;
    for (const key of ["pm_out_log_path", "pm_err_log_path"]) {
      const value = env[key];
      if (typeof value === "string" && value) knownLogs.add(value);
    }
  }
  if (!knownLogs.has(file)) return res.status(400).json({ error: "Path is not a PM2 log file" });

  const result = await readPm2LogFile(file, lines);
  if (result.error) return res.status(500).json({ error: result.error });
  res.setHeader("Cache-Control", "no-store");
  res.json({ path: file, lines: result.lines });
});

router.get("/system/pm2/:name", async (req, res) => {
  const { processes, error } = await listPm2Processes();
  if (error) return res.status(503).json({ error });
  const proc = processes.find((p) => p.name === req.params.name || String(p.pm_id) === req.params.name);
  if (!proc) return res.status(404).json({ error: "Process not found" });
  const env = (proc.pm2_env ?? {}) as Record<string, unknown>;
  res.json({
    id: proc.pm_id,
    name: proc.name,
    pid: proc.pid,
    status: (env.status as string) ?? "unknown",
    cpu: proc.monit?.cpu ?? 0,
    memory: proc.monit?.memory ?? 0,
    uptime: (env.pm_uptime as number) ?? 0,
    restarts: (env.restart_time as number) ?? 0,
    interpreter: (env.exec_interpreter as string) ?? "node",
    script: (env.pm_exec_path as string) ?? "",
    cwd: pm2ProcessCwd(proc),
    watch: (env.watch as boolean) ?? false,
    nodeVersion: (env.node_version as string) ?? "",
    logFile: (env.pm_out_log_path as string) ?? "",
    errorFile: (env.pm_err_log_path as string) ?? "",
    execMode: (env.exec_mode as string) ?? "fork",
    createdAt: (env.created_at as number) ?? 0,
  });
});

router.get("/system/pm2/:name/logs", async (req, res) => {
  const requestedLines = Number.parseInt(String(req.query.lines ?? "100"), 10);
  const lines = Number.isFinite(requestedLines) ? Math.max(25, Math.min(requestedLines, 500)) : 100;

  // Root-owned PM2 logs usually live under a directory the service user cannot read.
  if (pm2Context() === "root-bridge") {
    const { logs, error } = await readPm2Logs(req.params.name, lines);
    if (error || !logs) return res.status(500).json({ error: error ?? "Failed to read PM2 logs" });
    return res.json(logs);
  }

  const { processes, error } = await listPm2Processes();
  if (error) return res.status(503).json({ error });
  const proc = processes.find((p) => p.name === req.params.name || String(p.pm_id) === req.params.name);
  if (!proc) return res.status(404).json({ error: "Process not found" });
  const env = (proc.pm2_env ?? {}) as Record<string, unknown>;
  const outLog = (env.pm_out_log_path as string) ?? "";
  const errLog = (env.pm_err_log_path as string) ?? "";
  const readLog = (file: string): string[] => {
    if (!file || !fs.existsSync(file)) return [];
    try {
      return execFileSync("tail", ["-n", String(lines), "--", file], { timeout: 3000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        .split("\n").filter(Boolean);
    } catch { return []; }
  };
  res.json({ stdout: readLog(outLog), stderr: readLog(errLog), outFile: outLog, errFile: errLog });
});

async function pm2Action(res: Response, action: "start" | "stop" | "restart" | "flush" | "delete", name: string) {
  const result = await runPm2Action(action, name);
  if (!result.ok) return res.status(500).json({ error: result.error ?? "Process operation failed" });
  res.json({ ok: true, output: [result.stdout, result.stderr].filter(Boolean).join("\n").trim() });
}

router.post("/system/pm2/:name/restart", async (req, res) => {
  const name = req.params.name;
  const flush = await runPm2Action("flush", name, 20000);
  const restart = await runPm2Action("restart", name, 20000);
  if (!restart.ok) return res.status(500).json({ error: restart.error ?? "Process operation failed" });
  const output = [flush.stdout, flush.stderr, restart.stdout, restart.stderr].filter(Boolean).join("\n").trim();
  res.json({ ok: true, output });
});

router.post("/system/pm2/:name/stop", (req, res) => pm2Action(res, "stop", req.params.name));

router.post("/system/pm2/:name/start", (req, res) => pm2Action(res, "start", req.params.name));

router.post("/system/pm2/:name/flush", (req, res) => pm2Action(res, "flush", req.params.name));

router.post("/system/pm2/:name/delete", (req, res) => pm2Action(res, "delete", req.params.name));

router.post("/system/pm2/:name/rebuild-restart", (req, res) => {
  const name = req.params.name;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const send = (event: string, data: Record<string, unknown>) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // flush if underlying socket supports it
    if (typeof (res as unknown as { flush?: () => void }).flush === "function") {
      (res as unknown as { flush: () => void }).flush();
    }
  };

  void (async () => {
    const { processes, error } = await listPm2Processes();
    if (error) {
      send("error", { message: error });
      res.end();
      return;
    }
    const proc: Pm2RawProcess | undefined = processes.find((p) => p.name === name);
    if (!proc) {
      send("error", { message: `Process "${name}" not found` });
      res.end();
      return;
    }

    const streamBuild = (command: string, args: string[], label: string, cwd?: string): Promise<number | null> => {
      send("info", { message: label });
      const child = spawn(command, args, {
        cwd,
        detached: false,
        env: { ...process.env, FORCE_COLOR: "0" },
      });
      child.stdout?.on("data", (chunk: Buffer) => {
        send("output", { text: chunk.toString() });
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        send("output", { text: chunk.toString() });
      });
      req.on("close", () => { try { child.kill(); } catch { /* ignore */ } });
      return new Promise<number | null>((resolve) => child.on("close", resolve));
    };

    let code: number | null;
    if (pm2Context() === "root-bridge") {
      // Root-owned apps often live in directories the service user cannot read or write.
      // Run the build through the scoped bridge so it uses root's PM2 metadata and permissions.
      const invocation = pm2Invocation(["build", name]);
      code = await streamBuild(invocation.command, invocation.args, `Running build as root for ${name}…`);
    } else {
      const cwd = pm2ProcessCwd(proc);
      if (!cwd) {
        send("error", { message: "Cannot determine process working directory" });
        res.end();
        return;
      }
      const pkgPath = path.join(cwd, "package.json");
      if (!fs.existsSync(pkgPath)) {
        send("error", { message: `No package.json found in ${cwd}` });
        res.end();
        return;
      }
      let pkg: { scripts?: Record<string, string> };
      try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")); } catch {
        send("error", { message: "Failed to read package.json" });
        res.end();
        return;
      }
      const buildScript = pkg.scripts?.build;
      if (!buildScript) {
        send("error", { message: "No \"build\" script found in package.json" });
        res.end();
        return;
      }
      const pm = fs.existsSync(path.join(cwd, "pnpm-lock.yaml")) ? "pnpm"
        : fs.existsSync(path.join(cwd, "yarn.lock")) ? "yarn"
        : "npm";
      code = await streamBuild(pm, ["run", "build"], `Running ${pm} run build in ${cwd}…`, cwd);
    }

    if (code !== 0) {
      send("error", { message: `Build exited with code ${code ?? "unknown"}` });
      res.end();
      return;
    }
    send("info", { message: "Build complete. Flushing logs and restarting…" });
    const flush = await runPm2Action("flush", name, 20000);
    const restart = await runPm2Action("restart", name, 20000);
    if (!restart.ok) {
      send("error", { message: `Restart failed: ${restart.error ?? "unknown error"}` });
    } else {
      send("done", { ok: true, output: [flush.stdout, flush.stderr, restart.stdout, restart.stderr].filter(Boolean).join("\n").trim() });
    }
    res.end();
  })();
});

router.get("/system/git", async (_req, res) => {
  try {
    const searchRoots = ["/root", "/home", "/var/www", "/opt"];
    const repos: { path: string; branch: string; remote: string; lastCommit: string; dirty: boolean }[] = [];
    const checked = new Set<string>();

    const tryAddRepo = (dir: string) => {
      if (checked.has(dir) || !fs.existsSync(path.join(dir, ".git"))) return;
      checked.add(dir);
      repos.push({
        path: dir,
        branch: run(`git -C "${dir}" rev-parse --abbrev-ref HEAD 2>/dev/null`),
        remote: run(`git -C "${dir}" remote get-url origin 2>/dev/null`),
        lastCommit: run(`git -C "${dir}" log -1 --format="%h %s" 2>/dev/null`),
        dirty: run(`git -C "${dir}" status --porcelain 2>/dev/null`).length > 0,
      });
    };

    const pm2CWDs: string[] = [];
    const pm2List = await listPm2Processes(5000);
    pm2List.processes.forEach((p) => {
      const cwd = pm2ProcessCwd(p);
      if (cwd) pm2CWDs.push(cwd);
    });

    [...searchRoots, ...pm2CWDs].forEach((base) => {
      if (!fs.existsSync(base)) return;
      tryAddRepo(base);
      try {
        fs.readdirSync(base, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith("."))
          .forEach((d) => tryAddRepo(path.join(base, d.name)));
      } catch { /* permission denied */ }
    });

    res.json({ repos });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to scan git repos";
    res.status(500).json({ error: message });
  }
});

// GET /system/git-info?path=/some/dir — git info for a specific directory (walks up to find .git)
router.get("/system/git-info", (req, res) => {
  try {
    const dirPath = String(req.query.path ?? "").trim();
    if (!dirPath || !fs.existsSync(dirPath)) return res.json({ isGit: false });

    // Walk up to find .git root
    let cur = dirPath;
    let gitRoot: string | null = null;
    for (let i = 0; i < 8; i++) {
      if (fs.existsSync(path.join(cur, ".git"))) { gitRoot = cur; break; }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    if (!gitRoot) return res.json({ isGit: false });

    const branch = run(`git -C "${gitRoot}" rev-parse --abbrev-ref HEAD 2>/dev/null`);
    const rawRemote = run(`git -C "${gitRoot}" remote get-url origin 2>/dev/null`);
    const remote = rawRemote.replace(/\/\/[^:]+:[^@]+@/, "//***:***@"); // strip token from URL
    const lastCommitRaw = run(`git -C "${gitRoot}" log -1 --format="%h|%s|%an|%ar" 2>/dev/null`);
    const [hash, subject, author, ago] = lastCommitRaw.split("|");
    const statusOut = run(`git -C "${gitRoot}" status --porcelain 2>/dev/null`);
    const dirty = statusOut.length > 0;
    const changedFiles = statusOut.split("\n").filter(Boolean).length;

    res.json({ isGit: true, gitRoot, branch, remote, lastCommit: { hash, subject, author, ago }, dirty, changedFiles });
  } catch (err) {
    res.json({ isGit: false, error: "Repository status unavailable" });
  }
});

router.get("/system/sites", (_req, res) => {
  const sitesDir = "/etc/nginx/sites-enabled";
  if (!fs.existsSync(sitesDir)) return res.json({ sites: [] });

  interface GitInfo {
    branch: string;
    remote: string;
    lastCommit: string;
    dirty: boolean;
    gitRoot: string;
  }

  interface SiteEntry {
    name: string;
    domain: string;
    root: string | null;
    proxyPass: string | null;
    ssl: boolean;
    status: number | null;
    git: GitInfo | null;
  }

  const findGitRoot = (startDir: string): string | null => {
    let cur = startDir;
    for (let i = 0; i < 8; i++) {
      if (fs.existsSync(path.join(cur, ".git"))) return cur;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    return null;
  };

  const getGitInfo = (dir: string): GitInfo | null => {
    if (!dir) return null;
    const gitRoot = findGitRoot(dir);
    if (!gitRoot) return null;
    try {
      const rawRemote = run(`git -C "${gitRoot}" remote get-url origin 2>/dev/null`);
      if (!rawRemote) return null;
      // Strip embedded tokens from HTTPS URLs
      const remote = rawRemote.replace(/https?:\/\/[^@]+@/, "https://");
      // Branch — use remote default branch if local HEAD has no commits yet
      let branch = run(`git -C "${gitRoot}" rev-parse --abbrev-ref HEAD 2>/dev/null`);
      if (!branch || branch === "HEAD") {
        const fetchHeadFile = path.join(gitRoot, ".git", "FETCH_HEAD");
        if (fs.existsSync(fetchHeadFile)) {
          const fh = fs.readFileSync(fetchHeadFile, "utf8").split("\n")[0];
          branch = fh.match(/branch '([^']+)'/)?.[1] ?? "main";
        } else {
          branch = "main";
        }
      }
      // Last commit — try local HEAD first, then FETCH_HEAD
      let lastCommit = run(`git -C "${gitRoot}" log -1 --format="%h %s" 2>/dev/null`);
      if (!lastCommit) {
        lastCommit = run(`git -C "${gitRoot}" log -1 --format="%h %s" FETCH_HEAD 2>/dev/null`);
      }
      const dirty = run(`git -C "${gitRoot}" status --porcelain 2>/dev/null`).length > 0;
      return { branch, remote, lastCommit, dirty, gitRoot };
    } catch { return null; }
  };

  const sites: SiteEntry[] = [];

  try {
    const files = fs.readdirSync(sitesDir).filter((f) => f !== "default");
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(sitesDir, file), "utf8");
        const domainMatches = [...content.matchAll(/server_name\s+([^;]+);/g)]
          .flatMap((m) => m[1].trim().split(/\s+/))
          .filter((d) => d !== "_" && !d.startsWith("~") && d.includes("."));
        const domain = domainMatches[0] ?? null;
        if (!domain) continue;

        const root = content.match(/root\s+([^;]+);/)?.[1]?.trim() ?? null;
        const proxyPassMatch = content.match(/proxy_pass\s+(https?:\/\/[^;]+);/)?.[1]?.trim() ?? null;
        const ssl = content.includes("listen 443");

        // Find git: check root dir first; for proxy-only sites resolve port → CWD via /proc
        let gitDir: string | null = root;
        // Only look up proc CWD when there's no static root (pure proxy site)
        if (!gitDir && proxyPassMatch) {
          const portMatch = proxyPassMatch.match(/:(\d+)/);
          if (portMatch) {
            const port = portMatch[1];
            try {
              const ssOut = run(`ss -tlnp 2>/dev/null | grep ':${port} '`);
              const pidMatch = ssOut.match(/pid=(\d+)/);
              if (pidMatch) {
                const procCwd = run(`readlink /proc/${pidMatch[1]}/cwd 2>/dev/null`);
                if (procCwd && fs.existsSync(procCwd)) gitDir = procCwd;
              }
            } catch { /* ignore */ }
          }
        }

        const git = gitDir ? getGitInfo(gitDir) : null;
        sites.push({ name: file, domain, root, proxyPass: proxyPassMatch, ssl, status: null, git });
      } catch { /* skip bad config */ }
    }
  } catch {
    return res.status(500).json({ error: "Cannot read nginx sites" });
  }

  const checks = sites.map(
    (site) =>
      new Promise<void>((resolve) => {
        const scheme = site.ssl ? "https" : "http";
        exec(
          `curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 -L "${scheme}://${site.domain}" 2>/dev/null`,
          { timeout: 12000 },
          (_, stdout) => {
            const code = parseInt(stdout.trim(), 10);
            site.status = isNaN(code) || code === 0 ? null : code;
            resolve();
          }
        );
      })
  );

  Promise.all(checks).then(() => res.json({ sites }));
});

router.post("/system/git-pull", (req, res) => {
  const { dir } = req.body as { dir?: string };
  if (!dir) return res.status(400).json({ error: "dir is required" });

  // Walk up to find the git root (mirrors getGitInfo logic)
  const findGitRoot = (startDir: string): string | null => {
    let cur = startDir;
    for (let i = 0; i < 8; i++) {
      if (fs.existsSync(path.join(cur, ".git"))) return cur;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    return null;
  };

  const gitRoot = findGitRoot(dir);
  if (!gitRoot) return res.status(400).json({ error: `No git repository found at or above: ${dir}` });

  // Determine default remote branch (main or master)
  const remoteBranch = run(`git -C "${gitRoot}" ls-remote --symref origin HEAD 2>/dev/null`)
    .match(/ref: refs\/heads\/(\S+)\s+HEAD/)?.[1] ?? "main";

  // Ensure local branch exists and tracks remote
  const localBranch = run(`git -C "${gitRoot}" rev-parse --abbrev-ref HEAD 2>/dev/null`);
  const hasCommits = run(`git -C "${gitRoot}" rev-parse HEAD 2>/dev/null`).length > 0;

  let pullCmd: string;
  if (!hasCommits) {
    // Fresh repo with existing files — fetch then reset hard (handles untracked files safely)
    pullCmd = `git -C "${gitRoot}" fetch origin ${remoteBranch} 2>&1 && git -C "${gitRoot}" reset --hard origin/${remoteBranch} 2>&1`;
  } else {
    // Repo with commits — ensure tracking then pull
    const trackSetup = (localBranch === "HEAD" || localBranch === "")
      ? `git -C "${gitRoot}" checkout -B ${remoteBranch} origin/${remoteBranch} 2>&1 && `
      : `git -C "${gitRoot}" branch --set-upstream-to=origin/${remoteBranch} ${remoteBranch} 2>/dev/null; `;
    pullCmd = `${trackSetup}git -C "${gitRoot}" pull origin ${remoteBranch} --no-rebase 2>&1`;
  }

  exec(
    pullCmd,
    { timeout: 60000, encoding: "utf8" },
    (err, stdout) => {
      const output = stdout?.trim() ?? "";
      if (err && !output) {
        return res.status(500).json({ ok: false, error: "Repository synchronization failed" });
      }
      res.json({ ok: !err, output, gitRoot });
    }
  );
});

router.post("/system/clear-cache", (_req, res) => {
  exec("sync", (syncErr) => {
    if (syncErr) {
      return res.status(500).json({ error: "System sync failed" });
    }
    exec("echo 3 > /proc/sys/vm/drop_caches", (cacheErr) => {
      if (cacheErr) {
        res.json({
          ok: true,
          cacheDropped: false,
          message: "Filesystem synced. Cache drop skipped — root privileges required.",
        });
      } else {
        res.json({
          ok: true,
          cacheDropped: true,
          message: "Filesystem synced and page cache dropped.",
        });
      }
    });
  });
});

export default router;
