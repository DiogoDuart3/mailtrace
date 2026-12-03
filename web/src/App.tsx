import { BarChart3, FolderKanban, KeyRound, LogOut, MailSearch, Server, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type AuthStatus, type OverviewData, type Project } from "./api";
import { MailAdminView } from "./components/MailAdminView";
import { MessagesView } from "./components/MessagesView";
import { OverviewView } from "./components/OverviewView";
import { ProjectsView } from "./components/ProjectsView";

type NavTab = "overview" | "messages" | "projects" | "mailadmin";

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [tab, setTab] = useState<NavTab>("overview");
  const [projects, setProjects] = useState<Project[]>([]);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [inspectMessageId, setInspectMessageId] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [authError, setAuthError] = useState("");

  // 2FA setup modal state
  const [totpModal, setTotpModal] = useState<{
    secret: string;
    otpauthUri: string;
    qrSvg: string;
    code: string;
    recoveryCodes?: string[];
    error?: string;
  } | null>(null);

  const loadAuth = async () => {
    const status = await api<AuthStatus>("/api/admin/auth/status");
    setAuth(status);
  };

  const loadDashboardData = async (projectFilter = selectedProjectId) => {
    const [pRes, oRes] = await Promise.all([
      api<{ projects: Project[] }>("/api/admin/projects"),
      api<OverviewData>(`/api/admin/overview${projectFilter ? `?projectId=${projectFilter}` : ""}`),
    ]);
    setProjects(pRes.projects);
    setOverview(oRes);
  };

  useEffect(() => {
    void loadAuth();
  }, []);

  const totpSetupRequired = Boolean(auth?.authenticated && auth.features.require2fa && !auth.admin?.totp_enabled);

  useEffect(() => {
    if (auth?.authenticated && !totpSetupRequired) {
      void loadDashboardData(selectedProjectId);
    }
  }, [auth?.authenticated, totpSetupRequired, selectedProjectId]);

  useEffect(() => {
    if (totpSetupRequired && !totpModal) {
      void startTotpSetup();
    }
  }, [totpSetupRequired]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const endpoint = auth?.needsSetup ? "/api/admin/auth/setup" : "/api/admin/auth/login";
      const res = await api<{ requiresTotp?: boolean }>(endpoint, {
        method: "POST",
        body: JSON.stringify(
          auth?.needsSetup
            ? { email, password, name }
            : { email, password, ...(needsTotp ? { totpCode } : {}) },
        ),
      });
      if (res.requiresTotp) {
        setNeedsTotp(true);
        return;
      }
      setPassword("");
      setTotpCode("");
      setNeedsTotp(false);
      await loadAuth();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    }
  };

  const startTotpSetup = async () => {
    const res = await api<{ secret: string; otpauthUri: string; qrSvg: string }>("/api/admin/auth/totp/init", {
      method: "POST",
    });
    setTotpModal({ secret: res.secret, otpauthUri: res.otpauthUri, qrSvg: res.qrSvg, code: "" });
  };

  const verifyTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpModal) return;
    try {
      const res = await api<{ recoveryCodes: string[] }>("/api/admin/auth/totp/verify", {
        method: "POST",
        body: JSON.stringify({ code: totpModal.code }),
      });
      setTotpModal({ ...totpModal, recoveryCodes: res.recoveryCodes, error: undefined });
      await loadAuth();
    } catch (err) {
      setTotpModal({ ...totpModal, error: err instanceof Error ? err.message : "Invalid code" });
    }
  };

  const [passwordModal, setPasswordModal] = useState<{
    current: string;
    next: string;
    confirm: string;
    error?: string;
    done?: boolean;
  } | null>(null);

  const submitPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModal) return;
    if (passwordModal.next !== passwordModal.confirm) {
      setPasswordModal({ ...passwordModal, error: "The new passwords do not match." });
      return;
    }
    try {
      await api("/api/admin/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: passwordModal.current, newPassword: passwordModal.next }),
      });
      setPasswordModal({ current: "", next: "", confirm: "", done: true });
    } catch (err) {
      setPasswordModal({ ...passwordModal, error: err instanceof Error ? err.message : "Could not change the password" });
    }
  };

  const logout = async () => {
    await api("/api/admin/auth/logout", { method: "POST" });
    setTotpModal(null);
    await loadAuth();
  };

  if (!auth) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading Mailtrace...</div>;
  }

  if (!auth.authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <form onSubmit={handleAuthSubmit} className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
          <div className="flex items-center gap-2.5 text-white">
            <img src="/logo.jpg" alt="Mailtrace" className="h-10 w-10 rounded-xl object-cover shadow-md" />
            <div>
              <h1 className="text-lg font-semibold leading-tight">Mailtrace</h1>
              <p className="text-xs text-slate-400">
                {auth.needsSetup ? "Create your admin account" : "Sign in to your dashboard"}
              </p>
            </div>
          </div>

          {authError && (
            <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {authError}
            </div>
          )}

          <div className="mt-6 space-y-4">
            {auth.needsSetup && (
              <div>
                <label className="block text-xs font-medium text-slate-300">Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your Name"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-300">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@yourdomain.com"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                required
                minLength={auth.needsSetup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={auth.needsSetup ? "Min 8 characters" : "••••••••"}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            {needsTotp && (
              <div>
                <label className="block text-xs font-medium text-slate-300">2FA Authenticator or Recovery Code</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="mt-1 w-full rounded-lg border border-indigo-500 bg-slate-800 px-3 py-2 font-mono text-sm tracking-widest text-white focus:outline-none"
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            className="mt-6 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-medium text-white hover:bg-indigo-500"
          >
            {auth.needsSetup ? "Initialize Mailtrace" : "Sign In"}
          </button>
        </form>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: "Overview", icon: BarChart3 },
    { id: "messages", label: "Messages", icon: MailSearch },
    { id: "projects", label: "Projects", icon: FolderKanban },
    { id: "mailadmin", label: "Mail Server", icon: Server },
  ];

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-950 text-slate-300">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4 text-white">
          <img src="/logo.jpg" alt="Mailtrace" className="h-8 w-8 rounded-lg object-cover" />
          <span className="text-base font-semibold tracking-tight">Mailtrace</span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                tab === item.id
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-900 hover:text-white"
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="truncate text-xs font-medium text-white">{auth.admin?.email}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
            <span
              className={`h-2 w-2 rounded-full ${auth.features.smtpUpstreamConfigured ? "bg-emerald-400" : "bg-amber-400"}`}
            />
            {auth.features.smtpUpstreamConfigured ? "SMTP Ready" : "Dry-run SMTP"}
          </div>
          {auth.admin?.totp_enabled ? (
            <div className="mt-2 inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-400">
              <ShieldCheck className="h-3 w-3" /> 2FA Protected
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void startTotpSetup()}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Enable 2FA (Required for SSO)
            </button>
          )}
          <button
            type="button"
            onClick={() => setPasswordModal({ current: "", next: "", confirm: "" })}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 py-1.5 text-xs text-slate-400 hover:bg-slate-900 hover:text-white"
          >
            <KeyRound className="h-3.5 w-3.5" /> Change Password
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 py-1.5 text-xs text-slate-400 hover:bg-slate-900 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        <div className="mx-auto max-w-6xl">
          {tab === "overview" && (
            <OverviewView
              data={overview}
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onInspectMessage={(id) => {
                setInspectMessageId(id);
                setTab("messages");
              }}
            />
          )}
          {tab === "messages" && (
            <MessagesView
              projects={projects}
              initialMessageId={inspectMessageId}
              onClearInitialMessage={() => setInspectMessageId(null)}
            />
          )}
          {tab === "projects" && (
            <ProjectsView
              projects={projects}
              features={auth.features}
              onChanged={() => void loadDashboardData(selectedProjectId)}
            />
          )}
          {tab === "mailadmin" && <MailAdminView features={auth.features} />}
        </div>
      </main>

      {passwordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Change password</h3>
              <button type="button" onClick={() => setPasswordModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>
            {passwordModal.done ? (
              <div className="space-y-4">
                <p className="text-sm text-emerald-700">Password changed. Your other sessions were signed out.</p>
                <button
                  type="button"
                  onClick={() => setPasswordModal(null)}
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void submitPasswordChange(e)} className="space-y-3">
                {passwordModal.error && <p className="text-xs text-rose-600">{passwordModal.error}</p>}
                <div>
                  <label className="block text-xs font-medium text-slate-600">Current password</label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={passwordModal.current}
                    onChange={(e) => setPasswordModal({ ...passwordModal, current: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">New password</label>
                  <input
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="At least 12 characters"
                    value={passwordModal.next}
                    onChange={(e) => setPasswordModal({ ...passwordModal, next: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Repeat new password</label>
                  <input
                    type="password"
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={passwordModal.confirm}
                    onChange={(e) => setPasswordModal({ ...passwordModal, confirm: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Change password
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {totpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Enable 2FA (TOTP)</h3>
              {totpSetupRequired && !totpModal.recoveryCodes ? (
                <button type="button" onClick={() => void logout()} className="text-xs text-slate-400 hover:text-slate-600">
                  Sign out
                </button>
              ) : (
                <button type="button" onClick={() => setTotpModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {totpSetupRequired && !totpModal.recoveryCodes && (
              <p className="mb-4 text-sm text-slate-600">This dashboard requires two-factor authentication. Set it up to continue.</p>
            )}
            {totpModal.recoveryCodes ? (
              <div className="space-y-4">
                <p className="text-sm text-emerald-700">
                  2FA is now enabled! Save these one-time recovery codes in a safe place:
                </p>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
                  {totpModal.recoveryCodes.map((c) => (
                    <span key={c}>{c}</span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setTotpModal(null)}
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={verifyTotpSetup} className="space-y-4">
                <p className="text-xs text-slate-600">
                  Scan this QR code with your authenticator app (1Password, Apple Passwords, Google Authenticator, or
                  Authy), then enter the 6-digit code below.
                </p>
                <a href={totpModal.otpauthUri} className="mx-auto block w-48" title="Open in an authenticator app on this device">
                  <img
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(totpModal.qrSvg)}`}
                    alt="QR code for your authenticator app"
                    className="h-48 w-48 rounded-lg border border-slate-200"
                  />
                </a>
                <div className="rounded-lg bg-slate-100 p-3">
                  <div className="text-[11px] font-medium text-slate-500">Can't scan? Enter this key (Base32)</div>
                  <code className="mt-1 block break-all font-mono text-xs font-semibold text-slate-900">
                    {totpModal.secret}
                  </code>
                </div>
                {totpModal.error && <p className="text-xs text-rose-600">{totpModal.error}</p>}
                <div>
                  <label className="block text-xs font-medium text-slate-600">6-digit code</label>
                  <input
                    type="text"
                    required
                    value={totpModal.code}
                    onChange={(e) => setTotpModal({ ...totpModal, code: e.target.value })}
                    placeholder="123456"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm tracking-widest"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Verify & Enable 2FA
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
