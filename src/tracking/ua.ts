export interface UserAgentInfo {
  deviceType: "desktop" | "mobile" | "tablet" | "proxy" | "bot" | "unknown";
  isBot: boolean;
  isProxy: boolean;
  proxyName: string;
}

const BOT_PATTERNS = [
  /barracuda/i,
  /proofpoint/i,
  /mimecast/i,
  /safelinks/i,
  /microsoft office protocol discovery/i,
  /ms-office/i,
  /curl\//i,
  /python-requests/i,
  /go-http-client/i,
  /headlesschrome/i,
  /bot\b/i,
  /crawler/i,
  /spider/i,
  /slurp/i,
  /facebookexternalhit/i,
  /slackbot/i,
  /whatsapp/i,
  /telegrambot/i,
];

export function classifyUserAgent(uaRaw: string): UserAgentInfo {
  const ua = (uaRaw || "").trim();
  if (!ua) {
    return { deviceType: "unknown", isBot: false, isProxy: false, proxyName: "" };
  }

  // Gmail image proxy
  if (/GoogleImageProxy/i.test(ua)) {
    return { deviceType: "proxy", isBot: false, isProxy: true, proxyName: "Gmail Image Proxy" };
  }

  // Apple Mail Privacy Protection (generic Mozilla/5.0 with no OS/browser details)
  if (/^Mozilla\/5\.0$/i.test(ua) || /AppleMail/i.test(ua)) {
    return { deviceType: "proxy", isBot: false, isProxy: true, proxyName: "Apple Mail Proxy" };
  }

  // Yahoo Mail Proxy
  if (/YahooMailProxy/i.test(ua)) {
    return { deviceType: "proxy", isBot: false, isProxy: true, proxyName: "Yahoo Mail Proxy" };
  }

  // Security scanners & bots
  if (BOT_PATTERNS.some((pattern) => pattern.test(ua))) {
    return { deviceType: "bot", isBot: true, isProxy: false, proxyName: "" };
  }

  if (/ipad|tablet|playbook|silk/i.test(ua)) {
    return { deviceType: "tablet", isBot: false, isProxy: false, proxyName: "" };
  }

  if (/mobile|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    return { deviceType: "mobile", isBot: false, isProxy: false, proxyName: "" };
  }

  if (/macintosh|windows nt|linux x86_64|x11|cros/i.test(ua)) {
    return { deviceType: "desktop", isBot: false, isProxy: false, proxyName: "" };
  }

  return { deviceType: "unknown", isBot: false, isProxy: false, proxyName: "" };
}
