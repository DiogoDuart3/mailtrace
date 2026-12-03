import { AtSign, ExternalLink, Globe, Inbox, Plus, Server, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type AliasItem, type AuthStatus, type MailboxItem, type MailDomain } from "../api";

export function MailAdminView({ features }: { features: AuthStatus["features"] }) {
  const [tab, setTab] = useState<"mailboxes" | "aliases" | "domains">("mailboxes");
  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([]);
  const [aliases, setAliases] = useState<AliasItem[]>([]);
  const [domains, setDomains] = useState<MailDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // New mailbox form
  const [mbLocal, setMbLocal] = useState("");
  const [mbDomain, setMbDomain] = useState("");
  const [mbPassword, setMbPassword] = useState("");
  const [mbName, setMbName] = useState("");

  // New alias form
  const [alLocal, setAlLocal] = useState("");
  const [alDomain, setAlDomain] = useState("");
  const [alTargets, setAlTargets] = useState("");

  const loadAll = async () => {
    if (!features.mailAdminConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [dRes, mRes, aRes] = await Promise.all([
        api<{ domains: MailDomain[] }>("/api/admin/mail/domains"),
        api<{ mailboxes: MailboxItem[] }>("/api/admin/mail/mailboxes"),
        api<{ aliases: AliasItem[] }>("/api/admin/mail/aliases"),
      ]);
      setDomains(dRes.domains);
      setMailboxes(mRes.mailboxes);
      setAliases(aRes.aliases);
      if (!mbDomain && dRes.domains[0]) setMbDomain(dRes.domains[0].domain);
      if (!alDomain && dRes.domains[0]) setAlDomain(dRes.domains[0].domain);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load mail server data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [features.mailAdminConfigured]);

  if (!features.mailAdminConfigured) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Mail Server Admin</h1>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-start gap-3">
            <Server className="mt-0.5 h-5 w-5 text-indigo-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">iRedMail Integration Not Configured</h2>
              <p className="mt-1 text-sm text-slate-600">
                Mailtrace is currently running in <strong>email tracking mode</strong>. To manage mailboxes, aliases,
                catch-all domains, and Roundcube Webmail SSO, set these environment variables and restart:
              </p>
              <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-200">
{`VMAIL_DB_HOST=/var/run/postgresql
VMAIL_DB_DATABASE=vmail
VMAIL_DB_USERNAME=mailpanel
VMAIL_DB_PASSWORD=your-secret
WEBMAIL_URL=https://webmail.yourdomain.com
WEBMAIL_SSO_SECRET=your-sso-secret`}
              </pre>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const createMailbox = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await api("/api/admin/mail/mailboxes", {
        method: "POST",
        body: JSON.stringify({ local: mbLocal, domain: mbDomain, password: mbPassword, name: mbName }),
      });
      setMbLocal("");
      setMbPassword("");
      setMbName("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create mailbox");
    }
  };

  const deleteMailbox = async (username: string) => {
    if (!confirm(`Delete mailbox ${username}?`)) return;
    await api(`/api/admin/mail/mailboxes/${encodeURIComponent(username)}`, { method: "DELETE" });
    await loadAll();
  };

  const createAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const targets = alTargets
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api("/api/admin/mail/aliases", {
        method: "POST",
        body: JSON.stringify({ local: alLocal, domain: alDomain, targets }),
      });
      setAlLocal("");
      setAlTargets("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create alias");
    }
  };

  const deleteAlias = async (address: string) => {
    if (!confirm(`Delete alias ${address}?`)) return;
    await api(`/api/admin/mail/aliases/${encodeURIComponent(address)}`, { method: "DELETE" });
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Mail Server Admin</h1>
          <p className="text-sm text-slate-500">Driver: {features.mailAdminDriver}</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
          {(
            [
              { id: "mailboxes", label: `Mailboxes (${mailboxes.length})`, icon: Inbox },
              { id: "aliases", label: `Aliases (${aliases.length})`, icon: AtSign },
              { id: "domains", label: `Domains (${domains.length})`, icon: Globe },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                tab === t.id ? "bg-indigo-600 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-400">Loading mail server resources...</p>
      ) : tab === "mailboxes" ? (
        <div className="space-y-4">
          <form onSubmit={createMailbox} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5">
            <input
              type="text"
              required
              value={mbLocal}
              onChange={(e) => setMbLocal(e.target.value)}
              placeholder="local-part"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <select
              value={mbDomain}
              onChange={(e) => setMbDomain(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>
                  @{d.domain}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={mbName}
              onChange={(e) => setMbName(e.target.value)}
              placeholder="Display name"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={10}
              value={mbPassword}
              onChange={(e) => setMbPassword(e.target.value)}
              placeholder="Password (10+ chars)"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" /> Add Mailbox
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Address</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Forwarding</th>
                  <th className="px-4 py-3">Quota</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mailboxes.map((m) => (
                  <tr key={m.username}>
                    <td className="px-4 py-3 font-medium text-slate-900">{m.username}</td>
                    <td className="px-4 py-3 text-slate-600">{m.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {m.forwardings.length > 0 ? m.forwardings.join(", ") : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {(m.usedBytes / 1024 / 1024).toFixed(1)} MB / {m.quotaMb || "∞"} MB
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {features.webmailSsoConfigured && m.active && (
                          <a
                            href={`/api/admin/mail/webmail/${encodeURIComponent(m.username)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs text-indigo-600 hover:bg-slate-50"
                          >
                            Webmail <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteMailbox(m.username)}
                          className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === "aliases" ? (
        <div className="space-y-4">
          <form onSubmit={createAlias} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
            <input
              type="text"
              required
              value={alLocal}
              onChange={(e) => setAlLocal(e.target.value)}
              placeholder="alias-local"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <select
              value={alDomain}
              onChange={(e) => setAlDomain(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>
                  @{d.domain}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={alTargets}
              onChange={(e) => setAlTargets(e.target.value)}
              placeholder="target1@ex.com, target2@ex.com"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" /> Add Alias
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Alias</th>
                  <th className="px-4 py-3">Delivers To</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {aliases.map((a) => (
                  <tr key={a.address}>
                    <td className="px-4 py-3 font-medium text-slate-900">{a.address}</td>
                    <td className="px-4 py-3 text-slate-600">{a.targets.join(", ")}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void deleteAlias(a.address)}
                        className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Domain</th>
                <th className="px-4 py-3">Mailboxes</th>
                <th className="px-4 py-3">Aliases</th>
                <th className="px-4 py-3">Catch-all</th>
                <th className="px-4 py-3">Default Quota</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {domains.map((d) => (
                <tr key={d.domain}>
                  <td className="px-4 py-3 font-medium text-slate-900">{d.domain}</td>
                  <td className="px-4 py-3 text-slate-600">{d.mailboxCount}</td>
                  <td className="px-4 py-3 text-slate-600">{d.aliasCount}</td>
                  <td className="px-4 py-3 text-slate-600">{d.catchAll.join(", ") || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{d.defaultQuotaMb} MB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
