import { Activity, Eye, Mail, MousePointerClick, Send } from "lucide-react";
import type { OverviewData, Project } from "../api";

export function OverviewView({
  data,
  projects,
  selectedProjectId,
  onSelectProject,
  onInspectMessage,
}: {
  data: OverviewData | null;
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  onInspectMessage: (id: string) => void;
}) {
  const totals = data?.totals ?? {
    total: 0,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    failed: 0,
    total_opens: 0,
    total_clicks: 0,
    open_rate: 0,
    click_rate: 0,
  };

  const daily = data?.daily ?? [];
  const maxSent = Math.max(...daily.map((d) => d.sent), 1);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Overview</h1>
          <p className="text-sm text-slate-500">Email delivery, opens, and click activity across your projects.</p>
        </div>
        <select
          value={selectedProjectId}
          onChange={(e) => onSelectProject(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-xs focus:border-indigo-500 focus:outline-none"
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Emails Sent"
          value={String(totals.total)}
          sub={`${totals.failed} failed · ${totals.bounced} bounced`}
          icon={<Send className="h-4 w-4 text-indigo-600" />}
        />
        <StatCard
          label="Open Rate"
          value={`${totals.open_rate}%`}
          sub={`${totals.opened} opened (${totals.total_opens} total)`}
          icon={<Eye className="h-4 w-4 text-emerald-600" />}
        />
        <StatCard
          label="Click Rate"
          value={`${totals.click_rate}%`}
          sub={`${totals.clicked} clicked (${totals.total_clicks} total)`}
          icon={<MousePointerClick className="h-4 w-4 text-violet-600" />}
        />
        <StatCard
          label="Active Projects"
          value={String(projects.length)}
          sub="Multi-project tracking"
          icon={<Mail className="h-4 w-4 text-sky-600" />}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Last 14 Days Volume</h2>
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-indigo-500" /> Sent
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" /> Opened
              </span>
            </div>
          </div>
          {daily.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-400">
              No email activity yet. Create a project and send a test email!
            </div>
          ) : (
            <div className="flex h-48 items-end gap-2 pt-4">
              {daily.map((d) => (
                <div key={d.day} className="group flex flex-1 flex-col items-center gap-1.5">
                  <div className="flex h-36 w-full items-end justify-center gap-1">
                    <div
                      title={`${d.day}: ${d.sent} sent`}
                      style={{ height: `${Math.max((d.sent / maxSent) * 100, 4)}%` }}
                      className="w-full max-w-4 rounded-t bg-indigo-500 transition-opacity group-hover:opacity-80"
                    />
                    <div
                      title={`${d.day}: ${d.opened} opened`}
                      style={{ height: `${d.opened > 0 ? Math.max((d.opened / maxSent) * 100, 4) : 0}%` }}
                      className="w-full max-w-4 rounded-t bg-emerald-500 transition-opacity group-hover:opacity-80"
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">{d.day.slice(5)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
          <div className="mb-4 flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900">Recent Events</h2>
          </div>
          <div className="space-y-3">
            {(data?.recentEvents ?? []).length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-400">No events recorded yet.</p>
            ) : (
              data!.recentEvents.slice(0, 8).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onInspectMessage(ev.message_id)}
                  className="flex w-full items-start justify-between gap-3 rounded-lg p-2 text-left transition hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <EventBadge type={ev.type} />
                      <span className="truncate text-xs font-medium text-slate-800">{ev.to_email}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">{ev.subject || "(no subject)"}</p>
                    {ev.is_proxy ? (
                      <span className="text-[10px] text-amber-600">{ev.proxy_name || "Email Proxy"}</span>
                    ) : ev.is_bot ? (
                      <span className="text-[10px] text-slate-400">Bot / Scanner</span>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-400">
                    {new Date(ev.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</span>
        {icon}
      </div>
      <div className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{value}</div>
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </div>
  );
}

export function EventBadge({ type }: { type: string }) {
  const styles: Record<string, string> = {
    opened: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    clicked: "bg-violet-50 text-violet-700 ring-violet-200",
    delivered: "bg-sky-50 text-sky-700 ring-sky-200",
    sent: "bg-indigo-50 text-indigo-700 ring-indigo-200",
    bounced: "bg-rose-50 text-rose-700 ring-rose-200",
    complained: "bg-rose-50 text-rose-700 ring-rose-200",
    failed: "bg-rose-50 text-rose-700 ring-rose-200",
    queued: "bg-slate-100 text-slate-600 ring-slate-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset ${styles[type] || styles.queued}`}
    >
      {type}
    </span>
  );
}
