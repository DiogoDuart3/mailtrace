import { BarChart3, FolderKanban, LogOut, Mail, MailSearch, Server } from "lucide-react";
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
  const [authError, setAuthError] = useState("");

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

  useEffect(() => {
    if (auth?.authenticated) {
      void loadDashboardData(selectedProjectId);
    }
  }, [auth?.authenticated, selectedProjectId]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const endpoint = auth?.needsSetup ? "/api/admin/auth/setup" : "/api/admin/auth/login";
      await api(endpoint, {
        method: "POST",
        body: JSON.stringify(auth?.needsSetup ? { email, password, name } : { email, password }),
      });
      setPassword("");
      await loadAuth();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    }
  };

  const logout = async () => {
    await api("/api/admin/auth/logout", { method: "POST" });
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
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600">
              <Mail className="h-5 w-5" />
            </div>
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
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600">
            <Mail className="h-4 w-4" />
          </div>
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
    </div>
  );
}
