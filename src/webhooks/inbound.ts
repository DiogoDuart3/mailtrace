export interface NormalizedWebhookEvent {
  externalId?: string;
  messageId?: string;
  toEmail?: string;
  type: "delivered" | "bounced" | "complained" | "opened" | "clicked";
  url?: string;
  rawPayload: unknown;
}

const EVENT_TYPE_MAP: Record<string, NormalizedWebhookEvent["type"]> = {
  "email.delivered": "delivered",
  delivered: "delivered",
  "email.bounced": "bounced",
  bounced: "bounced",
  bounce: "bounced",
  hard_bounce: "bounced",
  soft_bounce: "bounced",
  "email.complained": "complained",
  complained: "complained",
  complaint: "complained",
  "email.opened": "opened",
  opened: "opened",
  open: "opened",
  "email.clicked": "clicked",
  clicked: "clicked",
  click: "clicked",
};

export function parseProviderWebhook(
  provider: string,
  body: Record<string, unknown>,
): NormalizedWebhookEvent | null {
  const normalizedProvider = provider.toLowerCase();

  if (normalizedProvider === "resend") {
    const rawType = String(body.type || "").toLowerCase();
    const mapped = EVENT_TYPE_MAP[rawType];
    if (!mapped) return null;

    const data = (body.data && typeof body.data === "object" ? body.data : {}) as Record<string, unknown>;
    const toList = Array.isArray(data.to) ? data.to : [];
    const click = (data.click && typeof data.click === "object" ? data.click : {}) as Record<string, unknown>;

    return {
      externalId: data.email_id ? String(data.email_id) : undefined,
      toEmail: toList[0] ? String(toList[0]) : undefined,
      type: mapped,
      url: click.link ? String(click.link) : undefined,
      rawPayload: body,
    };
  }

  if (normalizedProvider === "cloudflare") {
    const rawType = String(body.event || body.type || "").toLowerCase();
    const mapped = EVENT_TYPE_MAP[rawType];
    if (!mapped) return null;

    return {
      externalId: body.message_id ? String(body.message_id) : undefined,
      toEmail: body.recipient ? String(body.recipient) : body.to ? String(body.to) : undefined,
      type: mapped,
      url: body.url ? String(body.url) : undefined,
      rawPayload: body,
    };
  }

  // Generic webhook format: { type, message_id?, external_id?, to?, url? }
  const rawType = String(body.type || body.event || "").toLowerCase();
  const mapped = EVENT_TYPE_MAP[rawType];
  if (!mapped) return null;

  return {
    messageId: body.message_id ? String(body.message_id) : undefined,
    externalId: body.external_id ? String(body.external_id) : undefined,
    toEmail: body.to ? String(body.to) : undefined,
    type: mapped,
    url: body.url ? String(body.url) : undefined,
    rawPayload: body,
  };
}
