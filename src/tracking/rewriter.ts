import { randomBytes } from "node:crypto";

// 43-byte 1x1 transparent GIF
export const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export interface RewrittenLink {
  token: string;
  originalUrl: string;
}

export interface RewriteResult {
  html: string;
  pixelUrl: string | null;
  links: RewrittenLink[];
}

export function generateTrackingToken(bytes = 18): string {
  return randomBytes(bytes).toString("base64url");
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function encodeHtmlAttr(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Injects an open-tracking pixel and/or rewrites <a href="..."> links for click tracking.
 * Skips mailto:, tel:, #, javascript:, unsubscribe links, and links with data-no-track.
 */
export function rewriteHtmlForTracking(options: {
  html: string;
  trackingBaseUrl: string;
  openToken: string;
  trackOpens: boolean;
  trackClicks: boolean;
}): RewriteResult {
  const baseUrl = options.trackingBaseUrl.replace(/\/+$/, "");
  let html = options.html;
  const links: RewrittenLink[] = [];

  if (options.trackClicks) {
    // Map identical URLs within the same email to the same token to keep DB compact
    const urlToToken = new Map<string, string>();

    html = html.replace(
      /<a\b([^>]*?)\bhref=(["'])([^"']+)\2([^>]*)>/gi,
      (fullMatch, before: string, quote: string, rawHref: string, after: string) => {
        const attrs = `${before} ${after}`;
        if (/data-no-track/i.test(attrs)) {
          return fullMatch;
        }

        const decodedUrl = decodeHtmlEntities(rawHref.trim());
        if (!isSafeHttpUrl(decodedUrl)) {
          return fullMatch;
        }

        // Do not rewrite our own tracking URLs if already rewritten
        if (decodedUrl.startsWith(`${baseUrl}/t/`)) {
          return fullMatch;
        }

        let token = urlToToken.get(decodedUrl);
        if (!token) {
          token = generateTrackingToken(14);
          urlToToken.set(decodedUrl, token);
          links.push({ token, originalUrl: decodedUrl });
        }

        const trackedUrl = `${baseUrl}/t/c/${token}`;
        return `<a${before}href=${quote}${encodeHtmlAttr(trackedUrl)}${quote}${after}>`;
      },
    );
  }

  let pixelUrl: string | null = null;
  if (options.trackOpens) {
    pixelUrl = `${baseUrl}/t/o/${options.openToken}.gif`;
    const pixelTag = `<img src="${encodeHtmlAttr(pixelUrl)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;opacity:0;" />`;

    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${pixelTag}</body>`);
    } else {
      html = `${html}\n${pixelTag}`;
    }
  }

  return { html, pixelUrl, links };
}
