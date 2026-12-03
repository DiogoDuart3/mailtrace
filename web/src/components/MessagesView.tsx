import { ExternalLink, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type MessageRow, type Project, type TrackingEventRow, type TrackingLinkRow } from "../api";
import { EventBadge } from "./OverviewView";

export function MessagesView({
  projects,
  initialMessageId,
  onClearInitialMessage,
}: {
  projects: Project[];
  initialMessageId: string | null;
  onClearInitialMessage: () => void;
}) {
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<{
    message: MessageRow;
    events: TrackingEventRow[];
    links: TrackingLinkRow[];
  } | null>(null);

  const loadMessages = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (projectId) qs.set("projectId", projectId);
      if (status) qs.set("status", status);
      if (query) qs.set("q", query);
      const res = await api<{ messages: MessageRow[]; total: number }>(`/api/admin/messages?${qs.toString()}`);
      setMessages(res.messages);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMessages();
  }, [projectId, status]);

  useEffect(() => {
    if (initialMessageId) {
      void openDetail(initialMessageId);
      onClearInitialMessage();
    }
  }, [initialMessageId]);

  const openDetail = async (id: string) => {
    const res = await api<{ message: MessageRow; events: TrackingEventRow[]; links: TrackingLinkRow[] }>(
      `/api/admin/messages/${id}`,
    );
    setDetail(res);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Messages</h1>
          <p className="text-sm text-slate-500">
            See every recipient, delivery status, opens, clicks, and device/proxy breakdown ({total} total).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadMessages()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void loadMessages()}
            placeholder="Search by recipient, sender, or subject..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">All statuses</option>
          <option value="sent">Sent</option>
          <option value="delivered">Delivered</option>
          <option value="opened">Opened</option>
          <option value="clicked">Clicked</option>
          <option value="bounced">Bounced</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Recipient</th>
                <th className="px-4 py-3">Subject</th>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Opens</th>
                <th className="px-4 py-3 text-right">Clicks</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    Loading messages...
                  </td>
                </tr>
              ) : messages.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    No messages found.
                  </td>
                </tr>
              ) : (
                messages.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => void openDetail(m.id)}
                    className="cursor-pointer transition hover:bg-slate-50"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">{m.to_email}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-600">{m.subject || "(no subject)"}</td>
                    <td className="px-4 py-3 text-slate-500">{m.project_name}</td>
                    <td className="px-4 py-3">
                      <EventBadge type={m.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700">{m.open_count}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700">{m.click_count}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                      {new Date(m.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <EventBadge type={detail.message.status} />
                  <span className="text-xs uppercase text-slate-400">{detail.message.source}</span>
                </div>
                <h2 className="mt-1 truncate text-lg font-semibold text-slate-900">
                  {detail.message.subject || "(no subject)"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 text-xs">
                <div>
                  <dt className="text-slate-400">To</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{detail.message.to_email}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">From</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{detail.message.from_email}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Opens (Unique)</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {detail.message.open_count} ({detail.message.unique_open_count})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Clicks</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{detail.message.click_count}</dd>
                </div>
                {detail.message.error_message && (
                  <div className="col-span-2">
                    <dt className="text-rose-500">Error</dt>
                    <dd className="mt-0.5 font-mono text-rose-700">{detail.message.error_message}</dd>
                  </div>
                )}
              </dl>

              {detail.links.length > 0 && (
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Tracked Links</h3>
                  <div className="space-y-2">
                    {detail.links.map((l) => (
                      <div
                        key={l.token}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                      >
                        <a
                          href={l.original_url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-w-0 items-center gap-1.5 truncate text-indigo-600 hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{l.original_url}</span>
                        </a>
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 font-mono font-medium text-slate-700">
                          {l.click_count} clicks
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Activity Timeline ({detail.events.length})
                </h3>
                <div className="space-y-3">
                  {detail.events.map((ev) => (
                    <div key={ev.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <EventBadge type={ev.type} />
                          {ev.device_type && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                              {ev.proxy_name || ev.device_type}
                            </span>
                          )}
                          {ev.is_bot ? (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">bot</span>
                          ) : null}
                        </div>
                        <span className="text-slate-400">{new Date(ev.created_at).toLocaleString()}</span>
                      </div>
                      {ev.url && <p className="mt-1.5 truncate text-indigo-600">{ev.url}</p>}
                      {ev.user_agent && <p className="mt-1 truncate text-[11px] text-slate-400">{ev.user_agent}</p>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
