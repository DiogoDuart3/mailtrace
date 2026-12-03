import { Check, Copy, KeyRound, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, type AuthStatus, type Project } from "../api";

export function ProjectsView({
  projects,
  features,
  onChanged,
}: {
  projects: Project[];
  features: AuthStatus["features"];
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [defaultFrom, setDefaultFrom] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<{ projectName: string; key: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [testTarget, setTestTarget] = useState<{ projectId: string; to: string; result?: string } | null>(null);
  const [error, setError] = useState("");

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setCreating(true);
    try {
      const res = await api<{ project: Project; apiKey: string }>("/api/admin/projects", {
        method: "POST",
        body: JSON.stringify({ name, defaultFrom, webhookUrl }),
      });
      setRevealedKey({ projectName: res.project.name, key: res.apiKey });
      setName("");
      setDefaultFrom("");
      setWebhookUrl("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setCreating(false);
    }
  };

  const rotateKey = async (project: Project) => {
    const res = await api<{ apiKey: string }>(`/api/admin/projects/${project.id}/rotate-key`, { method: "POST" });
    setRevealedKey({ projectName: project.name, key: res.apiKey });
    onChanged();
  };

  const deleteProject = async (project: Project) => {
    if (!confirm(`Delete project "${project.name}" and all its tracked messages?`)) return;
    await api(`/api/admin/projects/${project.id}`, { method: "DELETE" });
    onChanged();
  };

  const sendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testTarget) return;
    try {
      const res = await api<{ messageId: string; simulated: boolean; pixelUrl: string }>(
        `/api/admin/projects/${testTarget.projectId}/test-send`,
        {
          method: "POST",
          body: JSON.stringify({ to: testTarget.to }),
        },
      );
      setTestTarget({
        ...testTarget,
        result: res.simulated
          ? `Recorded in dry-run mode (no upstream SMTP set). Open pixel URL: ${res.pixelUrl}`
          : `Sent! Message ID: ${res.messageId}`,
      });
      onChanged();
    } catch (err) {
      setTestTarget({ ...testTarget, result: err instanceof Error ? err.message : "Failed" });
    }
  };

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const apiHost = features.appUrl || window.location.origin;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Projects & Integration</h1>
        <p className="text-sm text-slate-500">
          Create a project per app to get an isolated API key, SMTP relay credentials, and webhook stream.
        </p>
      </div>

      {revealedKey && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-emerald-900">
                API Key for {revealedKey.projectName} (copy now — shown once)
              </p>
              <code className="mt-1 block break-all rounded bg-white px-2.5 py-1.5 font-mono text-xs text-emerald-900">
                {revealedKey.key}
              </code>
            </div>
            <button
              type="button"
              onClick={() => void copyText(revealedKey.key)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-800"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={createProject} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">New Project</h2>
        {error && <p className="mb-3 text-xs text-rose-600">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. My SaaS)"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="email"
            value={defaultFrom}
            onChange={(e) => setDefaultFrom(e.target.value)}
            placeholder="Default From (optional)"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="url"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="Webhook URL (optional)"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Create Project
        </button>
      </form>

      <div className="grid gap-4">
        {projects.map((p) => (
          <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">{p.slug}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  API Key: <code className="font-mono">{p.api_key_prefix}••••••••</code> ·{" "}
                  {p.message_count ?? 0} sent · {p.opened_count ?? 0} opened
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTestTarget({ projectId: p.id, to: "" })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Send className="h-3.5 w-3.5" /> Test Email
                </button>
                <button
                  type="button"
                  onClick={() => void rotateKey(p)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <KeyRound className="h-3.5 w-3.5" /> Rotate Key
                </button>
                <button
                  type="button"
                  onClick={() => void deleteProject(p)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {testTarget?.projectId === p.id && (
              <form onSubmit={sendTest} className="mt-4 rounded-lg bg-slate-50 p-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    required
                    value={testTarget.to}
                    onChange={(e) => setTestTarget({ ...testTarget, to: e.target.value })}
                    placeholder="recipient@example.com"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    Send Test
                  </button>
                </div>
                {testTarget.result && (
                  <p className="mt-2 break-all font-mono text-[11px] text-slate-700">{testTarget.result}</p>
                )}
              </form>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-900 p-5 text-slate-100 shadow-xs">
        <h2 className="text-sm font-semibold">Quick Integration</h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-400">HTTP Send API (cURL)</p>
            <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-emerald-300">
{`curl -X POST ${apiHost}/api/v1/send \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": "alice@example.com",
    "subject": "Welcome!",
    "html": "<p>Hello! <a href=\\"https://example.com\\">Click here</a></p>"
  }'`}
            </pre>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-400">
              SMTP Relay (Laravel / Node / Python / Any App)
            </p>
            <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-sky-300">
{`MAIL_MAILER=smtp
MAIL_HOST=${new URL(apiHost).hostname}
MAIL_PORT=${features.smtpRelayPort}
MAIL_USERNAME=mailtrace
MAIL_PASSWORD=YOUR_API_KEY`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
