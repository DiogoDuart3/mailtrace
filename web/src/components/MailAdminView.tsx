import {
  ArrowRight,
  AtSign,
  ExternalLink,
  Forward,
  Globe,
  Inbox,
  KeyRound,
  Pencil,
  Plus,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, type AliasItem, type AuthStatus, type MailboxItem, type MailDomain } from "../api";

function randomPassword(length = 20): string {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function parseList(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

type ModalState =
  | { kind: "edit-mailbox"; mailbox: MailboxItem; name: string; quotaMb: number; active: boolean }
  | { kind: "password"; mailbox: MailboxItem; password: string }
  | { kind: "forwarding"; mailbox: MailboxItem; targets: string; keepCopy: boolean }
  | { kind: "edit-alias"; alias: AliasItem; targets: string; name: string; active: boolean }
  | { kind: "catch-all"; domain: MailDomain; targets: string }
  | null;

export function MailAdminView({ features }: { features: AuthStatus["features"] }) {
  const [tab, setTab] = useState<"mailboxes" | "aliases" | "domains">("mailboxes");
  const [mailboxes, setMailboxes] = useState<MailboxItem[]>([]);
  const [aliases, setAliases] = useState<AliasItem[]>([]);
  const [domains, setDomains] = useState<MailDomain[]>([]);
  const [domainFilter, setDomainFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState<ModalState>(null);

  // New mailbox form
  const [mbLocal, setMbLocal] = useState("");
  const [mbDomain, setMbDomain] = useState("");
  const [mbPassword, setMbPassword] = useState(() => randomPassword());
  const [mbName, setMbName] = useState("");

  // New alias form
  const [alLocal, setAlLocal] = useState("");
  const [alDomain, setAlDomain] = useState("");
  const [alTargets, setAlTargets] = useState("");
  const [alName, setAlName] = useState("");

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(""), 3000);
  };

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
                Mailtrace is currently running in <strong>email tracking mode</strong>. To manage mailboxes, passwords,
                redirects/forwarding, aliases, domain catch-all, and Roundcube Webmail SSO, set these environment
                variables and restart:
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
      showNotice(`Mailbox ${mbLocal}@${mbDomain} created`);
      setMbLocal("");
      setMbPassword(randomPassword());
      setMbName("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create mailbox");
    }
  };

  const deleteMailbox = async (username: string) => {
    if (!confirm(`Delete mailbox ${username}? Existing mail files remain on disk.`)) return;
    await api(`/api/admin/mail/mailboxes/${encodeURIComponent(username)}`, { method: "DELETE" });
    showNotice(`Mailbox ${username} deleted`);
    await loadAll();
  };

  const createAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await api("/api/admin/mail/aliases", {
        method: "POST",
        body: JSON.stringify({ local: alLocal, domain: alDomain, targets: parseList(alTargets), name: alName }),
      });
      showNotice(`Alias ${alLocal}@${alDomain} created`);
      setAlLocal("");
      setAlTargets("");
      setAlName("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create alias");
    }
  };

  const deleteAlias = async (address: string) => {
    if (!confirm(`Delete alias ${address}?`)) return;
    await api(`/api/admin/mail/aliases/${encodeURIComponent(address)}`, { method: "DELETE" });
    showNotice(`Alias ${address} deleted`);
    await loadAll();
  };

  const submitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setError("");
    try {
      if (modal.kind === "edit-mailbox") {
        await api(`/api/admin/mail/mailboxes/${encodeURIComponent(modal.mailbox.username)}`, {
          method: "PATCH",
          body: JSON.stringify({ name: modal.name, quotaMb: modal.quotaMb, active: modal.active }),
        });
        showNotice(`Updated ${modal.mailbox.username}`);
      } else if (modal.kind === "password") {
        await api(`/api/admin/mail/mailboxes/${encodeURIComponent(modal.mailbox.username)}`, {
          method: "PATCH",
          body: JSON.stringify({ password: modal.password }),
        });
        showNotice(`Password updated for ${modal.mailbox.username}`);
      } else if (modal.kind === "forwarding") {
        await api(`/api/admin/mail/mailboxes/${encodeURIComponent(modal.mailbox.username)}`, {
          method: "PATCH",
          body: JSON.stringify({ forwardings: parseList(modal.targets), keepCopy: modal.keepCopy }),
        });
        showNotice(`Forwarding saved for ${modal.mailbox.username}`);
      } else if (modal.kind === "edit-alias") {
        await api(`/api/admin/mail/aliases/${encodeURIComponent(modal.alias.address)}`, {
          method: "PATCH",
          body: JSON.stringify({ targets: parseList(modal.targets), name: modal.name, active: modal.active }),
        });
        showNotice(`Alias ${modal.alias.address} updated`);
      } else if (modal.kind === "catch-all") {
        await api(`/api/admin/mail/domains/${encodeURIComponent(modal.domain.domain)}/catch-all`, {
          method: "PUT",
          body: JSON.stringify({ targets: parseList(modal.targets) }),
        });
        showNotice(`Catch-all saved for ${modal.domain.domain}`);
      }
      setModal(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed");
    }
  };

  const visibleMailboxes = domainFilter ? mailboxes.filter((m) => m.domain === domainFilter) : mailboxes;
  const visibleAliases = domainFilter ? aliases.filter((a) => a.domain === domainFilter) : aliases;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Mail Server Admin</h1>
          <p className="text-sm text-slate-500">
            Manage mailboxes, passwords, redirects/forwarding, aliases, catch-all & Webmail SSO ({features.mailAdminDriver}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {tab !== "domains" && domains.length > 1 && (
            <select
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            >
              <option value="">All domains</option>
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>
                  {d.domain}
                </option>
              ))}
            </select>
          )}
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
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">{error}</div>
      )}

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
              type="text"
              required
              minLength={10}
              value={mbPassword}
              onChange={(e) => setMbPassword(e.target.value)}
              placeholder="Password (10+ chars)"
              className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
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
                  <th className="px-4 py-3">Forwarding / Redirects</th>
                  <th className="px-4 py-3">Quota</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleMailboxes.map((m) => (
                  <tr key={m.username}>
                    <td className="px-4 py-3 font-medium text-slate-900">{m.username}</td>
                    <td className="px-4 py-3 text-slate-600">{m.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      <div>{m.forwardings.length > 0 ? m.forwardings.join(", ") : "—"}</div>
                      {!m.keepCopy && <div className="text-[11px] text-amber-600">redirect only (no local copy)</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {(m.usedBytes / 1024 / 1024).toFixed(1)} MB / {m.quotaMb || "∞"} MB
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          m.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {m.active ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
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
                          title="Edit mailbox"
                          onClick={() =>
                            setModal({
                              kind: "edit-mailbox",
                              mailbox: m,
                              name: m.name,
                              quotaMb: m.quotaMb,
                              active: m.active,
                            })
                          }
                          className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Change password"
                          onClick={() => setModal({ kind: "password", mailbox: m, password: randomPassword() })}
                          className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Forwarding / Redirects"
                          onClick={() =>
                            setModal({
                              kind: "forwarding",
                              mailbox: m,
                              targets: m.forwardings.join(", "),
                              keepCopy: m.keepCopy,
                            })
                          }
                          className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                        >
                          <Forward className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete mailbox"
                          onClick={() => void deleteMailbox(m.username)}
                          className="rounded border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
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
          <form onSubmit={createAlias} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5">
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
            <input
              type="text"
              value={alName}
              onChange={(e) => setAlName(e.target.value)}
              placeholder="Description (optional)"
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
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleAliases.map((a) => (
                  <tr key={a.address}>
                    <td className="px-4 py-3 font-medium text-slate-900">{a.address}</td>
                    <td className="px-4 py-3 text-slate-600">{a.targets.join(", ")}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          a.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {a.active ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Edit alias"
                          onClick={() =>
                            setModal({
                              kind: "edit-alias",
                              alias: a,
                              targets: a.targets.join(", "),
                              name: a.name,
                              active: a.active,
                            })
                          }
                          className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete alias"
                          onClick={() => void deleteAlias(a.address)}
                          className="rounded border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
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
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {domains.map((d) => (
                <tr key={d.domain}>
                  <td className="px-4 py-3 font-medium text-slate-900">{d.domain}</td>
                  <td className="px-4 py-3 text-slate-600">{d.mailboxCount}</td>
                  <td className="px-4 py-3 text-slate-600">{d.aliasCount}</td>
                  <td className="px-4 py-3">
                    <CatchAllStatus domain={d} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">{d.defaultQuotaMb} MB</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setModal({ kind: "catch-all", domain: d, targets: d.catchAll.join(", ") })}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3 w-3" /> Catch-all
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <form onSubmit={submitModal} className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {modal.kind === "edit-mailbox" && `Edit ${modal.mailbox.username}`}
                {modal.kind === "password" && `Change password — ${modal.mailbox.username}`}
                {modal.kind === "forwarding" && `Forwarding — ${modal.mailbox.username}`}
                {modal.kind === "edit-alias" && `Edit alias — ${modal.alias.address}`}
                {modal.kind === "catch-all" && `Catch-all — ${modal.domain.domain}`}
              </h3>
              <button type="button" onClick={() => setModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            {modal.kind === "edit-mailbox" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Display Name</label>
                  <input
                    type="text"
                    value={modal.name}
                    onChange={(e) => setModal({ ...modal, name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Quota (MB, 0 = unlimited)</label>
                  <input
                    type="number"
                    min={0}
                    value={modal.quotaMb}
                    onChange={(e) => setModal({ ...modal, quotaMb: Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={modal.active}
                    onChange={(e) => setModal({ ...modal, active: e.target.checked })}
                  />
                  Active
                </label>
              </div>
            )}

            {modal.kind === "password" && (
              <div>
                <label className="block text-xs font-medium text-slate-600">New Password (copy before saving)</label>
                <input
                  type="text"
                  required
                  minLength={10}
                  value={modal.password}
                  onChange={(e) => setModal({ ...modal, password: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm"
                />
              </div>
            )}

            {modal.kind === "forwarding" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Forward to (comma-separated, leave empty to disable)
                  </label>
                  <input
                    type="text"
                    value={modal.targets}
                    onChange={(e) => setModal({ ...modal, targets: e.target.value })}
                    placeholder="user@gmail.com, team@domain.com"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={modal.keepCopy}
                    onChange={(e) => setModal({ ...modal, keepCopy: e.target.checked })}
                  />
                  Keep a copy in this mailbox
                </label>
              </div>
            )}

            {modal.kind === "edit-alias" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Deliver to (comma-separated)</label>
                  <input
                    type="text"
                    required
                    value={modal.targets}
                    onChange={(e) => setModal({ ...modal, targets: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Description</label>
                  <input
                    type="text"
                    value={modal.name}
                    onChange={(e) => setModal({ ...modal, name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={modal.active}
                    onChange={(e) => setModal({ ...modal, active: e.target.checked })}
                  />
                  Active
                </label>
              </div>
            )}

            {modal.kind === "catch-all" && (
              <div>
                <div className="mb-3">
                  <CatchAllStatus domain={modal.domain} />
                </div>
                <p className="mb-3 text-xs text-slate-500">
                  Email sent to any address at {modal.domain.domain} that is not a mailbox or alias goes to these
                  addresses. Addresses with a <code>+</code> tag are not caught.
                </p>
                <label className="block text-xs font-medium text-slate-600">
                  Deliver to (comma-separated, leave empty to turn catch-all off)
                </label>
                <input
                  type="text"
                  value={modal.targets}
                  onChange={(e) => setModal({ ...modal, targets: e.target.value })}
                  placeholder="catchall@yourdomain.com"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/** Shows whether a domain's catch-all is on, and where the mail goes. */
function CatchAllStatus({ domain }: { domain: MailDomain }) {
  if (domain.catchAll.length === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
        Off
      </span>
    );
  }

  const working = domain.active;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
          working ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
        }`}
        title={working ? "Catch-all is active" : "The domain is inactive, so the catch-all does not deliver"}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${working ? "bg-emerald-500" : "bg-amber-500"}`} />
        {working ? "On" : "Domain inactive"}
      </span>
      <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-label="delivers to" />
      {domain.catchAll.map((target) => (
        <span key={target} className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-800">
          {target}
        </span>
      ))}
    </div>
  );
}
