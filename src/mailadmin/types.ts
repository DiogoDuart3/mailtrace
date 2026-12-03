export interface MailDomain {
  domain: string;
  active: boolean;
  defaultQuotaMb: number;
  mailboxCount: number;
  aliasCount: number;
  catchAll: string[];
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

export interface MailAdminDriver {
  readonly driverName: string;
  isConfigured(): boolean;
  listDomains(): Promise<MailDomain[]>;
  setCatchAll(domain: string, targets: string[]): Promise<void>;
  listMailboxes(domain?: string): Promise<MailboxItem[]>;
  createMailbox(input: {
    local: string;
    domain: string;
    password: string;
    name?: string;
    quotaMb?: number | null;
  }): Promise<MailboxItem>;
  updateMailbox(
    username: string,
    input: { name?: string; quotaMb?: number; active?: boolean; password?: string; forwardings?: string[]; keepCopy?: boolean },
  ): Promise<void>;
  deleteMailbox(username: string, deletedBy?: string): Promise<void>;
  isMailboxActive(username: string): Promise<boolean>;
  listAliases(domain?: string): Promise<AliasItem[]>;
  createAlias(input: { local: string; domain: string; targets: string[]; name?: string }): Promise<AliasItem>;
  updateAlias(address: string, input: { targets: string[]; name?: string; active: boolean }): Promise<void>;
  deleteAlias(address: string): Promise<void>;
  createWebmailSsoUrl(mailbox: string): string | null;
  close(): Promise<void>;
}
