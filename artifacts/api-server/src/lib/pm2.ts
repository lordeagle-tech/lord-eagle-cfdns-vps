import { exec, execFileSync } from "node:child_process";
import fs from "node:fs";

export interface Pm2RawProcess {
  name: string;
  pm_id: number;
  pid: number;
  pm2_env?: Record<string, unknown> & {
    status?: string;
    pm_uptime?: number;
    restart_time?: number;
    exec_interpreter?: string;
    pm_exec_path?: string;
    cwd?: string;
    node_version?: string;
    watch?: boolean;
  };
  monit?: { memory?: number; cpu?: number };
}

export interface Pm2Result {
  ok: boolean;
  stdout: string;
  stderr: string;
  error: string | null;
}

export function pm2Command(): string {
  return process.env.CFDNS_PM2_COMMAND?.trim() || "pm2";
}

export function pm2Invocation(args: string[]): { command: string; args: string[] } {
  const [command, ...rest] = pm2Command().split(/\s+/).filter(Boolean);
  return { command: command ?? "pm2", args: [...rest, ...args] };
}

export function pm2Context(): "root-bridge" | "service-user" | "custom" {
  const command = pm2Command();
  if (command.includes("cfdns-pm2")) return "root-bridge";
  return command === "pm2" ? "service-user" : "custom";
}

export function isPm2Installed(): boolean {
  const tokens = pm2Command().split(/\s+/);
  const executable = tokens[0] ?? "pm2";
  const target = executable === "sudo"
    ? tokens.slice(1).find((token) => token.startsWith("/"))
    : executable.includes("/") ? executable : undefined;

  if (target) return fs.existsSync(target);

  try {
    execFileSync("sh", ["-c", `command -v ${shellQuote(executable)} >/dev/null 2>&1`], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function buildCommand(args: string[]): string {
  return [pm2Command(), ...args.map(shellQuote)].join(" ");
}

function describeError(result: { stderr: string; message: string }): string {
  const text = (result.stderr || result.message).trim();
  if (!text) return "PM2 command failed";
  const line = text.split("\n").map((part) => part.trim()).filter(Boolean).at(-1) ?? text;
  if (line.includes("sudo:") || line.toLowerCase().includes("password")) {
    return "Scoped PM2 access is not configured or not permitted for this service user.";
  }
  return line.slice(0, 500);
}

export function runPm2(args: string[], timeout = 8000): Promise<Pm2Result> {
  return new Promise((resolve) => {
    exec(buildCommand(args), { timeout, maxBuffer: 12 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        error: err ? describeError({ stderr: stderr ?? "", message: err.message }) : null,
      });
    });
  });
}

export async function listPm2Processes(timeout = 8000): Promise<{ processes: Pm2RawProcess[]; error: string | null }> {
  const result = await runPm2(["jlist"], timeout);
  if (!result.ok) return { processes: [], error: result.error ?? "PM2 command failed" };

  const text = result.stdout.trim();
  if (!text) return { processes: [], error: "PM2 returned no output" };

  // Some PM2 versions print a banner or warning before the JSON array.
  const start = text.indexOf("[");
  if (start === -1) return { processes: [], error: "PM2 returned an unreadable process list" };

  try {
    const parsed: unknown = JSON.parse(text.slice(start));
    if (!Array.isArray(parsed)) return { processes: [], error: "PM2 returned an unreadable process list" };
    return { processes: parsed as Pm2RawProcess[], error: null };
  } catch {
    return { processes: [], error: "PM2 returned an unreadable process list" };
  }
}

export function pm2ProcessCwd(proc: Pm2RawProcess): string {
  const env = proc.pm2_env;
  return String(env?.pm_cwd ?? env?.cwd ?? "");
}

export function formatPm2Process(proc: Pm2RawProcess) {
  const env = proc.pm2_env;
  return {
    id: proc.pm_id,
    name: proc.name,
    pid: proc.pid,
    status: env?.status ?? "unknown",
    cpu: proc.monit?.cpu ?? 0,
    memory: proc.monit?.memory ?? 0,
    uptime: env?.pm_uptime ?? 0,
    restarts: env?.restart_time ?? 0,
    interpreter: env?.exec_interpreter ?? "node",
    script: env?.pm_exec_path ?? "",
    cwd: pm2ProcessCwd(proc),
    watch: env?.watch ?? false,
    nodeVersion: env?.node_version ?? "",
  };
}

export async function runPm2Action(action: "start" | "stop" | "restart" | "flush" | "delete", name: string, timeout = 10000): Promise<Pm2Result> {
  return runPm2([action, name], timeout);
}

export interface Pm2Logs {
  stdout: string[];
  stderr: string[];
  outFile: string;
  errFile: string;
}

export async function readPm2Logs(name: string, lines: number): Promise<{ logs: Pm2Logs | null; error: string | null }> {
  const result = await runPm2(["logs", name, String(lines)], 8000);
  if (!result.ok) return { logs: null, error: result.error ?? "Failed to read PM2 logs" };

  try {
    const parsed = JSON.parse(result.stdout.trim()) as Partial<Pm2Logs>;
    return {
      logs: {
        stdout: Array.isArray(parsed.stdout) ? parsed.stdout.map(String) : [],
        stderr: Array.isArray(parsed.stderr) ? parsed.stderr.map(String) : [],
        outFile: typeof parsed.outFile === "string" ? parsed.outFile : "",
        errFile: typeof parsed.errFile === "string" ? parsed.errFile : "",
      },
      error: null,
    };
  } catch {
    return { logs: null, error: "PM2 returned unreadable log data" };
  }
}

export async function readPm2LogFile(file: string, lines: number): Promise<{ lines: string[]; error: string | null }> {
  if (pm2Context() === "root-bridge") {
    const result = await runPm2(["log-file", file, String(lines)], 8000);
    if (!result.ok) return { lines: [], error: result.error ?? "Failed to read PM2 log file" };
    return { lines: result.stdout.split("\n").filter(Boolean), error: null };
  }

  if (!file || !fs.existsSync(file)) return { lines: [], error: "PM2 log file does not exist" };
  try {
    const output = execFileSync("tail", ["-n", String(lines), "--", file], {
      timeout: 3000,
      encoding: "utf8",
      maxBuffer: 12 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return { lines: output.split("\n").filter(Boolean), error: null };
  } catch {
    return { lines: [], error: "Could not read PM2 log file" };
  }
}
