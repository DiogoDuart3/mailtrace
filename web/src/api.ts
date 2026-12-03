export interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  admin: { id: string; email: string; name: string; totp_enabled: boolean } | null;
  features: {
    mailAdminConfigured: boolean;
    mailAdminDriver: string;
    webmailSsoConfigured: boolean;
    require2fa: boolean;
    smtpRelayEnabled: boolean;
    smtpRelayPort: number;
    smtpUpstreamConfigured: boolean;
    trackingUrl: string;
    appUrl: string;
  };
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  api_key_prefix: string;
  track_opens: number;
  track_clicks: number;
  default_from: string;
  webhook_url: string;
  created_at: string;
  message_count?: number;
  opened_count?: number;
}

export interface MessageRow {
  id: string;
  project_id: string;
  project_name?: string;
  from_email: string;
  to_email: string;
  subject: string;
  status: string;
  source: string;
  open_count: number;
  unique_open_count: number;
  click_count: number;
  sent_at: string | null;
  delivered_at: string | null;
  first_opened_at: string | null;
  last_opened_at: string | null;
  first_clicked_at: string | null;
  bounced_at: string | null;
  error_message: string;
  created_at: string;
}

export interface TrackingEventRow {
  id: string;
  message_id: string;
  type: string;
  url: string;
  user_agent: string;
  device_type: string;
  is_bot: number;
  is_proxy: number;
  proxy_name: string;
  created_at: string;
  to_email?: string;
  subject?: string;
  project_name?: string;
}

export interface TrackingLinkRow {
  token: string;
  original_url: string;
  click_count: number;
}

export interface OverviewData {
  totals: {
    total: number;
    delivered: number;
    opened: number;
    clicked: number;
    bounced: number;
    failed: number;
    total_opens: number;
    total_clicks: number;
    open_rate: number;
    click_rate: number;
  };
  daily: Array<{ day: string; sent: number; opened: number; clicked: number }>;
  recentEvents: TrackingEventRow[];
}

export interface MailboxItem {
  username: string;
  name: string;
  domain: string;
  quotaMb: number;
  usedBytes: number;
  active: boolean;
  forwardings: string[];
  keepCopy: boolean;
  createdAt: string | null;
}

export interface AliasItem {
  address: string;
  name: string;
  domain: string;
  active: boolean;
  targets: string[];
}

export interface MailDomain {
  domain: string;
  active: boolean;
  defaultQuotaMb: number;
  mailboxCount: number;
  aliasCount: number;
  catchAll: string[];
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}
