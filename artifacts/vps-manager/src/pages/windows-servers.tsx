import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, CheckCircle2, Download, KeyRound, Loader2, Maximize, Monitor, MonitorPlay, Pencil, Plus, Radar, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

type WindowsServer = {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string | null;
  hasPassword: boolean;
  windowsVersion: string | null;
  edition: string | null;
  build: string | null;
  machineName: string | null;
  role: string | null;
  notes: string | null;
};

type Draft = {
  name: string;
  host: string;
  port: number;
  username: string;
  password: string;
  windowsVersion: string;
  edition: string;
  build: string;
  machineName: string;
  role: string;
  notes: string;
};

type Detection = {
  host: string;
  port: number;
  addresses: string[];
  reachable: boolean;
  reverseDns: string | null;
  suggestedName: string;
  certificateName: string | null;
  warning: string | null;
};

const emptyDraft = (): Draft => ({
  name: "",
  host: "",
  port: 3389,
  username: "",
  password: "",
  windowsVersion: "",
  edition: "",
  build: "",
  machineName: "",
  role: "",
  notes: "",
});

const fieldClass = "bg-[#111113] border-white/10 focus-visible:ring-[#ff5a1f]/40";

async function responseError(response: Response): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return body?.error || `Request failed (${response.status})`;
}

function rdpAddress(server: WindowsServer): string {
  const host = server.host.trim();
  if (/[\u0000-\u001f\u007f]/.test(host)) throw new Error("Connection profile contains invalid characters.");
  const wrapped = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${wrapped}:${server.port}`;
}

function downloadRdp(server: WindowsServer): void {
  const safeValue = (value: string) => {
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("Connection profile contains invalid characters.");
    return value;
  };
  const lines = [
    `full address:s:${rdpAddress(server)}`,
    ...(server.username ? [`username:s:${safeValue(server.username)}`] : []),
    "prompt for credentials:i:1",
    "promptcredentialonce:i:1",
    "screen mode id:i:2",
    "redirectclipboard:i:1",
    "",
  ];
  const file = new Blob([lines.join("\r\n")], { type: "application/x-rdp" });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${server.name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "windows-server"}.rdp`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function WindowsServersPage() {
  const { toast } = useToast();
  const [servers, setServers] = useState<WindowsServer[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [clearPassword, setClearPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detection, setDetection] = useState<Detection | null>(null);
  const [detectError, setDetectError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [desktopServer, setDesktopServer] = useState<WindowsServer | null>(null);
  const [desktopUrl, setDesktopUrl] = useState("");
  const [desktopError, setDesktopError] = useState("");
  const [desktopLoading, setDesktopLoading] = useState(false);
  const [gatewayReady, setGatewayReady] = useState<boolean | null>(null);
  const [search, setSearch] = useState("");
  const [testingId, setTestingId] = useState<number | null>(null);
  const desktopFrame = useRef<HTMLIFrameElement>(null);

  async function loadServers() {
    setLoading(true);
    setLoadError("");
    try {
      const [response, statusResponse] = await Promise.all([
        fetch("/api/windows-servers", { credentials: "include" }),
        fetch("/api/windows-servers/gateway-status", { credentials: "include" }),
      ]);
      if (!response.ok) throw new Error(await responseError(response));
      const body = await response.json();
      setServers(Array.isArray(body) ? body : []);
      if (statusResponse.ok) {
        const status = await statusResponse.json() as { configured?: boolean };
        setGatewayReady(Boolean(status.configured));
      } else {
        setGatewayReady(false);
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load Windows server profiles.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadServers(); }, []);

  function openNewForm() {
    setEditingId(null);
    setDraft(emptyDraft());
    setClearPassword(false);
    setDetection(null);
    setDetectError("");
    setShowForm(true);
  }

  function openEditForm(server: WindowsServer) {
    setEditingId(server.id);
    setDraft({
      name: server.name,
      host: server.host,
      port: server.port,
      username: server.username ?? "",
      password: "",
      windowsVersion: server.windowsVersion ?? "",
      edition: server.edition ?? "",
      build: server.build ?? "",
      machineName: server.machineName ?? "",
      role: server.role ?? "",
      notes: server.notes ?? "",
    });
    setClearPassword(false);
    setDetection(null);
    setDetectError("");
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(emptyDraft());
    setClearPassword(false);
    setDetection(null);
    setDetectError("");
  }

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function detectHost(host = draft.host) {
    if (!host.trim()) {
      setDetectError("Enter the server IP or hostname first.");
      return;
    }
    setDetecting(true);
    setDetectError("");
    setDetection(null);
    try {
      const response = await fetch("/api/windows-servers/detect", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: host.trim(), port: Number(draft.port) || 3389 }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json() as Detection;
      setDetection(result);
      setDraft((current) => ({
        ...current,
        host: result.host,
        name: current.name.trim() || result.suggestedName,
      }));
    } catch (error) {
      setDetectError(error instanceof Error ? error.message : "Could not check the Windows host.");
    } finally {
      setDetecting(false);
    }
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        host: draft.host.trim(),
        port: Number(draft.port),
        username: draft.username.trim() || undefined,
        windowsVersion: draft.windowsVersion.trim() || undefined,
        edition: draft.edition.trim() || undefined,
        build: draft.build.trim() || undefined,
        machineName: draft.machineName.trim() || undefined,
        role: draft.role.trim() || undefined,
        notes: draft.notes.trim() || undefined,
      };
      const name = draft.name.trim();
      if (name) payload.name = name;

      if (clearPassword) payload.password = "";
      else if (draft.password !== "") payload.password = draft.password;

      const response = await fetch(editingId ? `/api/windows-servers/${editingId}` : "/api/windows-servers", {
        method: editingId ? "PATCH" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const saved = await response.json() as WindowsServer;
      setServers((current) => editingId
        ? current.map((server) => server.id === editingId ? saved : server)
        : [...current, saved]);
      toast({ title: editingId ? "Windows server updated" : "Windows server added" });
      closeForm();
    } catch (error) {
      toast({
        title: "Could not save Windows server",
        description: error instanceof Error ? error.message : "Request failed.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  async function removeProfile(server: WindowsServer) {
    if (!window.confirm(`Remove the saved RDP profile for ${server.name}?`)) return;
    try {
      const response = await fetch(`/api/windows-servers/${server.id}`, { method: "DELETE", credentials: "include" });
      if (!response.ok) throw new Error(await responseError(response));
      setServers((current) => current.filter((item) => item.id !== server.id));
      toast({ title: "Windows server removed" });
    } catch (error) {
      toast({
        title: "Could not remove Windows server",
        description: error instanceof Error ? error.message : "Request failed.",
        variant: "destructive",
      });
    }
  }

  function handleDownload(server: WindowsServer) {
    try {
      downloadRdp(server);
    } catch (error) {
      toast({
        title: "Could not create RDP file",
        description: error instanceof Error ? error.message : "Invalid connection profile.",
        variant: "destructive",
      });
    }
  }

  async function openDesktop(server: WindowsServer) {
    setDesktopServer(server);
    setDesktopOpen(true);
    setDesktopUrl("");
    setDesktopError("");
    setDesktopLoading(true);
    try {
      const response = await fetch(`/api/windows-servers/${server.id}/desktop`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error(await responseError(response));
      const body = await response.json() as { url?: string };
      if (!body.url?.startsWith("/guacamole/")) throw new Error("The desktop gateway returned an invalid URL.");
      setDesktopUrl(body.url);
    } catch (error) {
      setDesktopError(error instanceof Error ? error.message : "Could not start the Windows desktop.");
    } finally {
      setDesktopLoading(false);
    }
  }

  async function testProfile(server: WindowsServer) {
    setTestingId(server.id);
    try {
      const response = await fetch(`/api/windows-servers/${server.id}/test`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) throw new Error(await responseError(response));
      const body = await response.json() as { reachable?: boolean; error?: string | null };
      if (body.reachable) {
        toast({ title: "RDP port reachable", description: `${server.host}:${server.port} accepted a TCP connection from the VPS.` });
      } else {
        toast({
          title: "RDP port unreachable",
          description: body.error || `The VPS could not reach ${server.host}:${server.port}. Check the firewall and that RDP is enabled.`,
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({
        title: "Connection test failed",
        description: error instanceof Error ? error.message : "Request failed.",
        variant: "destructive",
      });
    } finally {
      setTestingId(null);
    }
  }

  async function enterDesktopFullscreen() {
    try {
      await desktopFrame.current?.requestFullscreen();
    } catch (error) {
      toast({
        title: "Could not enter fullscreen",
        description: error instanceof Error ? error.message : "Fullscreen is not available in this browser.",
        variant: "destructive",
      });
    }
  }

  const visibleServers = servers.filter((server) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [server.name, server.host, server.username, server.windowsVersion, server.edition, server.build, server.machineName, server.role, server.notes]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });

  return (
    <div className="flex-1 min-h-0 overflow-y-auto" style={{ background: "#0b0b0c" }}>
      <div className="max-w-screen-xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="status-pulse" />
              <span className="ops-kicker">Windows / Remote Desktop</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight"><span className="brand-gradient">Windows Servers</span></h1>
            <p className="text-sm text-muted-foreground mt-1">Add the IP, username, and password from your provider, then open a full Windows desktop in your browser.</p>
          </div>
          <Button onClick={openNewForm} className="gap-2 self-start sm:self-auto" style={{ background: "linear-gradient(135deg,#ff5a1f,#ffd1c2)", color: "#0b0b0c" }}>
            <Plus className="w-4 h-4" /> Add Windows Server
          </Button>
        </header>

        <div className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 text-sm text-amber-100/80">
          Windows credentials are encrypted and stored on this panel so the desktop can sign in automatically. Only add servers you trust, and keep panel administrator access restricted.
        </div>

        {gatewayReady === false && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-200" role="alert">
            The browser desktop gateway is not configured on this VPS, so Open Desktop is unavailable. You can still download an .rdp file. Ask an administrator to set <code>GUACAMOLE_JSON_SECRET_KEY</code> and start the gateway.
          </div>
        )}

        {servers.length > 0 && (
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, host, role…" className={`${fieldClass} pl-9`} aria-label="Search Windows servers" />
          </div>
        )}

        {showForm && (
          <section className="rounded-2xl border p-4 sm:p-6 space-y-5" style={{ background: "#111113", borderColor: "rgba(255,90,31,.3)" }}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-bold text-lg">{editingId ? "Edit Windows server" : "Add a Windows server"}</h2>
                <p className="text-xs text-muted-foreground mt-1">Use the username and password your provider gave you. Other details are optional; the panel can check the host and suggest a name.</p>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={closeForm} aria-label="Close form"><X className="w-4 h-4" /></Button>
            </div>
            <form onSubmit={saveProfile} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 text-xs text-muted-foreground sm:col-span-2">
                  Hostname or IP address
                  <div className="flex gap-2">
                    <Input
                      required
                      maxLength={255}
                      spellCheck={false}
                      autoCapitalize="none"
                      title="Enter a hostname, IPv4 address, or IPv6 address"
                      className={`${fieldClass} font-mono`}
                      placeholder="win.example.com or 203.0.113.12"
                      value={draft.host}
                      onChange={(event) => {
                        setField("host", event.target.value);
                        setDetection(null);
                        setDetectError("");
                      }}
                    />
                    <Button type="button" variant="outline" className="shrink-0 gap-1.5" disabled={detecting} onClick={() => void detectHost()}>
                      {detecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Radar className="w-4 h-4" />}
                      {detecting ? "Checking…" : "Check host"}
                    </Button>
                  </div>
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  Username
                  <Input maxLength={191} autoComplete="off" className={`${fieldClass} font-mono`} placeholder="Administrator" value={draft.username} onChange={(event) => setField("username", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  Password
                  <Input
                    type="password"
                    maxLength={512}
                    autoComplete="new-password"
                    className={`${fieldClass} font-mono`}
                    placeholder={editingId ? "Leave blank to keep the saved password" : "Windows password"}
                    value={draft.password}
                    onChange={(event) => { setField("password", event.target.value); setClearPassword(false); }}
                  />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  Profile name <span className="opacity-60">(optional)</span>
                  <Input maxLength={191} className={fieldClass} placeholder="Auto-named from the host" value={draft.name} onChange={(event) => setField("name", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  RDP port
                  <Input required type="number" min={1} max={65535} className={`${fieldClass} font-mono`} value={draft.port} onChange={(event) => { setField("port", Number(event.target.value)); setDetection(null); }} />
                </label>
              </div>

              {editingId && servers.find((server) => server.id === editingId)?.hasPassword && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={clearPassword}
                    onChange={(event) => {
                      setClearPassword(event.target.checked);
                      if (event.target.checked) setField("password", "");
                    }}
                  />
                  Remove the saved password (the gateway will prompt for credentials)
                </label>
              )}

              {(detecting || detection || detectError) && (
                <div className="rounded-lg border border-white/10 bg-black/30 p-3 text-xs">
                  {detecting ? (
                    <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking DNS and RDP reachability…</span>
                  ) : detectError ? (
                    <span className="text-red-300">{detectError}</span>
                  ) : detection && (
                    <div className="space-y-1.5">
                      <div className={`flex items-center gap-2 font-semibold ${detection.reachable ? "text-emerald-300" : "text-amber-200"}`}>
                        {detection.reachable ? <CheckCircle2 className="w-4 h-4" /> : <Radar className="w-4 h-4" />}
                        {detection.reachable ? `RDP port ${detection.port} is reachable` : `RDP port ${detection.port} is not reachable yet`}
                      </div>
                      <div className="text-muted-foreground">
                        {detection.addresses.length > 0 ? `Resolves to ${detection.addresses.join(", ")}` : "Hostname did not resolve."}
                        {detection.reverseDns ? ` · Reverse DNS: ${detection.reverseDns}` : ""}
                        {detection.certificateName ? ` · Certificate: ${detection.certificateName}` : ""}
                      </div>
                      {detection.warning && <div className="text-amber-100/70">{detection.warning}</div>}
                    </div>
                  )}
                </div>
              )}

              <details className="rounded-lg border border-white/10 bg-white/[0.015] p-3">
                <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Optional server details</summary>
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5 text-xs text-muted-foreground">Windows version
                    <Input maxLength={191} className={fieldClass} placeholder="Windows Server 2022" value={draft.windowsVersion} onChange={(event) => setField("windowsVersion", event.target.value)} />
                  </label>
                  <label className="space-y-1.5 text-xs text-muted-foreground">Edition
                    <Input maxLength={191} className={fieldClass} placeholder="Datacenter" value={draft.edition} onChange={(event) => setField("edition", event.target.value)} />
                  </label>
                  <label className="space-y-1.5 text-xs text-muted-foreground">Build
                    <Input maxLength={100} className={fieldClass} placeholder="20348" value={draft.build} onChange={(event) => setField("build", event.target.value)} />
                  </label>
                  <label className="space-y-1.5 text-xs text-muted-foreground">Computer name
                    <Input maxLength={191} className={fieldClass} placeholder="WIN-PROD-01" value={draft.machineName} onChange={(event) => setField("machineName", event.target.value)} />
                  </label>
                  <label className="space-y-1.5 text-xs text-muted-foreground sm:col-span-2">Purpose / role
                    <Input maxLength={191} className={fieldClass} placeholder="Database, application server, domain controller…" value={draft.role} onChange={(event) => setField("role", event.target.value)} />
                  </label>
                  <label className="block space-y-1.5 text-xs text-muted-foreground sm:col-span-2">Notes
                    <Textarea maxLength={4000} className={`${fieldClass} min-h-20`} placeholder="Owner, environment, maintenance details…" value={draft.notes} onChange={(event) => setField("notes", event.target.value)} />
                  </label>
                </div>
              </details>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
                <Button type="submit" disabled={saving} className="gap-2" style={{ background: "linear-gradient(135deg,#ff5a1f,#ffd1c2)", color: "#0b0b0c" }}>
                  {saving ? "Saving…" : editingId ? "Save changes" : "Save profile"}
                </Button>
              </div>
            </form>
          </section>
        )}

        {loadError && <p className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300" role="alert">{loadError}</p>}

        {loading ? (
          <div className="rounded-2xl border border-white/10 p-8 text-sm text-muted-foreground animate-pulse">Loading Windows servers…</div>
        ) : servers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-8 sm:p-12 text-center">
            <Monitor className="w-10 h-10 mx-auto mb-3 text-[#ff5a1f]" />
            <h3 className="font-semibold">No Windows servers yet</h3>
            <p className="text-sm text-muted-foreground mt-1 mb-5">Add the IP, username, and password from your provider to open a live Windows desktop.</p>
            {!showForm && <Button onClick={openNewForm} className="gap-2"><Plus className="w-4 h-4" /> Add your first Windows server</Button>}
          </div>
        ) : visibleServers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-8 text-center">
            <Search className="w-8 h-8 mx-auto mb-3 text-muted-foreground" />
            <h3 className="font-semibold">No matching profiles</h3>
            <p className="text-sm text-muted-foreground mt-1">No Windows server matches “{search}”.</p>
            <Button variant="outline" size="sm" onClick={() => setSearch("")} className="mt-4">Clear search</Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {visibleServers.map((server) => (
              <article key={server.id} className="rounded-2xl border p-4 sm:p-5 space-y-4" style={{ background: "#111113", borderColor: "rgba(255,255,255,.08)" }}>
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,90,31,.1)" }}>
                    <Monitor className="w-5 h-5 text-[#ff5a1f]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-bold truncate">{server.name}</h2>
                    <p className="text-xs text-muted-foreground font-mono mt-1 break-all">{server.host}:{server.port}{server.username ? ` · ${server.username}` : ""}</p>
                  </div>
                  {server.hasPassword && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                      <KeyRound className="h-3 w-3" /> Credentials saved
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  {[
                    ["Windows", [server.windowsVersion, server.edition].filter(Boolean).join(" · ")],
                    ["Build", server.build],
                    ["Computer", server.machineName],
                    ["Role", server.role],
                  ].filter(([, value]) => value).map(([label, value]) => (
                    <div key={label as string} className="min-w-0">
                      <div className="text-muted-foreground">{label}</div>
                      <div className="mt-0.5 break-words">{value}</div>
                    </div>
                  ))}
                </div>
                {server.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words">{server.notes}</p>}
                <div className="flex flex-wrap justify-end gap-2 border-t border-white/5 pt-3">
                  <Button size="sm" onClick={() => void openDesktop(server)} disabled={gatewayReady !== true} title={gatewayReady === true ? undefined : "The browser desktop gateway is not configured."} className="gap-1.5" style={{ background: "linear-gradient(135deg,#ff5a1f,#ffd1c2)", color: "#0b0b0c" }}>
                    <MonitorPlay className="w-3.5 h-3.5" /> Open Desktop
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void testProfile(server)} disabled={testingId === server.id} className="gap-1.5">
                    <Activity className="w-3.5 h-3.5" /> {testingId === server.id ? "Testing…" : "Test RDP"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleDownload(server)} className="gap-1.5"><Download className="w-3.5 h-3.5" /> Download .rdp</Button>
                  <Button size="sm" variant="ghost" onClick={() => openEditForm(server)} className="gap-1.5"><Pencil className="w-3.5 h-3.5" /> Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void removeProfile(server)} className="gap-1.5 text-destructive"><Trash2 className="w-3.5 h-3.5" /> Remove</Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      <Dialog
        open={desktopOpen}
        onOpenChange={(open) => {
          setDesktopOpen(open);
          if (!open) {
            setDesktopUrl("");
            setDesktopError("");
            setDesktopServer(null);
          }
        }}
      >
        <DialogContent className="flex h-[94vh] w-[96vw] max-w-none flex-col gap-3 p-4">
          <DialogHeader className="pr-10">
            <DialogTitle className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-[#ff5a1f]" />
              {desktopServer ? `${desktopServer.name} · Windows desktop` : "Windows desktop"}
            </DialogTitle>
            <DialogDescription>
              {desktopServer?.hasPassword
                ? "Signing in with the saved Windows credentials for this server."
                : "Enter credentials in the remote desktop sign-in prompt. No password is saved for this server."}
            </DialogDescription>
          </DialogHeader>
          {desktopLoading && <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Preparing a secure desktop session…</div>}
          {desktopError && <p className="rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300" role="alert">{desktopError}</p>}
          {desktopUrl && (
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-white/10 bg-black">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="absolute right-3 top-3 z-10 gap-2 bg-black/80"
                onClick={() => void enterDesktopFullscreen()}
              >
                <Maximize className="h-3.5 w-3.5" /> Fullscreen
              </Button>
              <iframe
                ref={desktopFrame}
                title={desktopServer ? `Remote Windows desktop: ${desktopServer.name}` : "Remote Windows desktop"}
                src={desktopUrl}
                referrerPolicy="no-referrer"
                allow="clipboard-read; clipboard-write; fullscreen"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
