import { NextResponse } from "next/server";
import {
  isSmtpConfigured,
  resolveLeadRecipient,
  sendLeadEmail,
  type LeadAttachment,
} from "@/lib/mailer";
import {
  MAX_UPLOAD_BYTES,
  checkBotSignals,
  checkOrigin,
  createLeadRateLimiters,
  getClientIp,
  normalizeEmail,
  validateLeadSubmission,
  validateUpload,
  type RateLimitResult,
} from "@/lib/form-security";

export const runtime = "nodejs";

const SECURITY_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
// Attachment cap plus generous room for text fields and multipart framing.
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 512 * 1024;
const WEBHOOK_TIMEOUT_MS = 8000;

// Per-instance memory: limits apply per server process (see report risks).
const limiters = createLeadRateLimiters();

function json(body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
}

function tooManyRequests(result: RateLimitResult) {
  const minutes = Math.ceil(result.retryAfterSeconds / 60);
  return json(
    {
      ok: false,
      error: `Too many submissions. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      retryAfterSeconds: result.retryAfterSeconds,
    },
    429,
    {
      ...rateLimitHeaders(result),
      "Retry-After": String(result.retryAfterSeconds),
      "X-RateLimit-Reset": String(result.retryAfterSeconds),
    },
  );
}

export async function POST(req: Request) {
  try {
    if (!checkOrigin(req.headers).ok) {
      return json({ ok: false, error: "Cross-origin requests are not allowed." }, 403);
    }

    const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.startsWith("multipart/form-data")) {
      return json({ ok: false, error: "Unsupported content type." }, 415);
    }

    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return json({ ok: false, error: "Submission is too large. Files must be 4 MB or smaller." }, 413);
    }

    const ipLimit = limiters.ip.check(getClientIp(req.headers));
    if (!ipLimit.allowed) return tooManyRequests(ipLimit);

    let fd: FormData;
    try {
      fd = await req.formData();
    } catch {
      return json({ ok: false, error: "Malformed form submission." }, 400);
    }

    const raw: Record<string, string> = {};
    let file: File | null = null;
    for (const [key, value] of fd.entries()) {
      if (typeof value === "string") {
        if (!(key in raw)) raw[key] = value;
      } else if (key === "file" && !file && value.size > 0) {
        file = value;
      }
    }

    const bot = checkBotSignals(raw.website, raw.formLoadedAt);
    if (!bot.ok) return json({ ok: false, error: bot.error }, 400);

    const validation = validateLeadSubmission(raw, { hasFile: Boolean(file) });
    if (!validation.ok) return json(validation, 400);

    let attachment: LeadAttachment | undefined;
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const upload = validateUpload(
        { name: file.name, type: file.type, size: file.size, bytes },
        validation.formType,
      );
      if (!upload.ok) {
        return json({ ok: false, error: upload.error, fieldErrors: { file: upload.error } }, 400);
      }
      attachment = {
        filename: upload.filename,
        content: Buffer.from(bytes),
        contentType: upload.contentType,
      };
    }

    const emailLimit = limiters.email.check(normalizeEmail(validation.data.email));
    if (!emailLimit.allowed) return tooManyRequests(emailLimit);

    const payload: Record<string, string> = {
      formType: validation.formType,
      ...validation.data,
      submittedAt: new Date().toISOString(),
      source: "rankrisetech.in",
    };
    const webhook = process.env.FORM_WEBHOOK_URL;
    const smtpReady = isSmtpConfigured() && Boolean(resolveLeadRecipient(payload.region));

    if (!smtpReady && !webhook) {
      return json(
        { ok: false, error: "Email delivery is not configured. Please call or WhatsApp us directly." },
        503,
      );
    }

    let webhookDelivered = false;
    if (webhook) {
      try {
        const webhookRes = await fetch(webhook, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        });
        webhookDelivered = webhookRes.ok;
        if (!webhookRes.ok) console.error(`Lead webhook returned HTTP ${webhookRes.status}`);
      } catch (err) {
        console.error(`Lead webhook delivery failed (${err instanceof Error ? err.name : "unknown"})`);
      }
      if (!webhookDelivered && !smtpReady) {
        return json(
          { ok: false, error: "Unable to deliver inquiry right now. Please call or WhatsApp us." },
          502,
        );
      }
    }

    let messageId: string | undefined;
    let previewUrl: string | undefined;
    if (smtpReady) {
      try {
        const result = await sendLeadEmail(payload, attachment);
        messageId = result.messageId;
        previewUrl = result.previewUrl;
      } catch (err) {
        console.error(`Lead email delivery failed (${err instanceof Error ? err.name : "unknown"})`);
        if (!webhookDelivered) {
          return json(
            { ok: false, error: "Unable to deliver inquiry right now. Please call or WhatsApp us." },
            502,
          );
        }
      }
    }

    return json(
      {
        ok: true,
        ...(messageId ? { messageId } : {}),
        ...(process.env.NODE_ENV !== "production" && previewUrl ? { previewUrl } : {}),
      },
      200,
      rateLimitHeaders(ipLimit),
    );
  } catch (err) {
    console.error(`Lead form error (${err instanceof Error ? err.name : "unknown"})`);
    return json({ ok: false, error: "Unable to process the form right now." }, 500);
  }
}
