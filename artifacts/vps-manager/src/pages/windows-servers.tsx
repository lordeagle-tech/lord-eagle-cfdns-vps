import { useEffect, useState, type FormEvent } from "react";
import { Download, Monitor, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

type WindowsServer = {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string | null;
  windowsVersion: string | null;
  edition: string | null;
  build: string | null;
  machineName: string | null;
  role: string | null;
  notes: string | null;
};

type Draft = Omit<WindowsServer, "id">;

const emptyDraft = (): Draft => ({
  name: "",
  host: "",
  port: 3389,
  username: "",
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

function downloadRdp(server: WindowsServer): void {
  const safeValue = (value: string) => {
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("Connection profile contains invalid characters.");
    return value;
  };
  const lines = [
    `full address:s:${safeValue(server.host)}:${server.port}`,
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
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  async function loadServers() {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/windows-servers", { credentials: "include" });
      if (!response.ok) throw new Error(await responseError(response));
      const body = await response.json();
      setServers(Array.isArray(body) ? body : []);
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
    setShowForm(true);
  }

  function openEditForm(server: WindowsServer) {
    setEditingId(server.id);
    setDraft({
      name: server.name,
      host: server.host,
      port: server.port,
      username: server.username ?? "",
      windowsVersion: server.windowsVersion ?? "",
      edition: server.edition ?? "",
      build: server.build ?? "",
      machineName: server.machineName ?? "",
      role: server.role ?? "",
      notes: server.notes ?? "",
    });
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(emptyDraft());
  }

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...draft,
        port: Number(draft.port),
        username: draft.username?.trim() || undefined,
        windowsVersion: draft.windowsVersion?.trim() || undefined,
        edition: draft.edition?.trim() || undefined,
        build: draft.build?.trim() || undefined,
        machineName: draft.machineName?.trim() || undefined,
        role: draft.role?.trim() || undefined,
        notes: draft.notes?.trim() || undefined,
      };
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
            <p className="text-sm text-muted-foreground mt-1">Save RDP profiles and maintain Windows inventory.</p>
          </div>
          <Button onClick={openNewForm} className="gap-2 self-start sm:self-auto" style={{ background: "linear-gradient(135deg,#ff5a1f,#ffd1c2)", color: "#0b0b0c" }}>
            <Plus className="w-4 h-4" /> Add Windows Server
          </Button>
        </header>

        <div className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 text-sm text-amber-100/80">
          RDP opens in your device’s Remote Desktop app; this page does not provide an in-browser desktop. Passwords are never saved here—your RDP client will prompt for them. Windows inventory below is entered manually.
        </div>

        {showForm && (
          <section className="rounded-2xl border p-4 sm:p-6 space-y-5" style={{ background: "#111113", borderColor: "rgba(255,90,31,.3)" }}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-bold text-lg">{editingId ? "Edit Windows server" : "Add a Windows server"}</h2>
                <p className="text-xs text-muted-foreground mt-1">Connection details are saved to your account. No password is requested or stored.</p>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={closeForm} aria-label="Close form"><X className="w-4 h-4" /></Button>
            </div>
            <form onSubmit={saveProfile} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 text-xs text-muted-foreground">Profile name
                  <Input required maxLength={191} className={fieldClass} placeholder="production-windows-01" value={draft.name} onChange={(event) => setField("name", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Hostname or IP
                  <Input required maxLength={255} className={`${fieldClass} font-mono`} placeholder="win.example.com" value={draft.host} onChange={(event) => setField("host", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">RDP port
                  <Input required type="number" min={1} max={65535} className={`${fieldClass} font-mono`} value={draft.port} onChange={(event) => setField("port", Number(event.target.value))} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Username <span className="opacity-60">(optional)</span>
                  <Input maxLength={191} autoComplete="off" className={`${fieldClass} font-mono`} placeholder="DOMAIN\\username" value={draft.username ?? ""} onChange={(event) => setField("username", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Windows version
                  <Input maxLength={191} className={fieldClass} placeholder="Windows Server 2022" value={draft.windowsVersion ?? ""} onChange={(event) => setField("windowsVersion", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Edition
                  <Input maxLength={191} className={fieldClass} placeholder="Datacenter" value={draft.edition ?? ""} onChange={(event) => setField("edition", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Build
                  <Input maxLength={100} className={fieldClass} placeholder="20348" value={draft.build ?? ""} onChange={(event) => setField("build", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">Computer name
                  <Input maxLength={191} className={fieldClass} placeholder="WIN-PROD-01" value={draft.machineName ?? ""} onChange={(event) => setField("machineName", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground sm:col-span-2">Purpose / role
                  <Input maxLength={191} className={fieldClass} placeholder="Database, application server, domain controller…" value={draft.role ?? ""} onChange={(event) => setField("role", event.target.value)} />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs text-muted-foreground">Notes
                <Textarea maxLength={4000} className={`${fieldClass} min-h-20`} placeholder="Owner, environment, maintenance details…" value={draft.notes ?? ""} onChange={(event) => setField("notes", event.target.value)} />
              </label>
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
            <p className="text-sm text-muted-foreground mt-1 mb-5">Add an RDP profile to keep connection details and inventory together.</p>
            {!showForm && <Button onClick={openNewForm} className="gap-2"><Plus className="w-4 h-4" /> Add your first Windows server</Button>}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {servers.map((server) => (
              <article key={server.id} className="rounded-2xl border p-4 sm:p-5 space-y-4" style={{ background: "#111113", borderColor: "rgba(255,255,255,.08)" }}>
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,90,31,.1)" }}>
                    <Monitor className="w-5 h-5 text-[#ff5a1f]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-bold truncate">{server.name}</h2>
                    <p className="text-xs text-muted-foreground font-mono mt-1 break-all">{server.host}:{server.port}{server.username ? ` · ${server.username}` : ""}</p>
                  </div>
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
                  <Button size="sm" variant="outline" onClick={() => handleDownload(server)} className="gap-1.5"><Download className="w-3.5 h-3.5" /> Download .rdp</Button>
                  <Button size="sm" variant="ghost" onClick={() => openEditForm(server)} className="gap-1.5"><Pencil className="w-3.5 h-3.5" /> Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void removeProfile(server)} className="gap-1.5 text-destructive"><Trash2 className="w-3.5 h-3.5" /> Remove</Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
