/**
 * Lead-form security primitives: rate limiting, Origin/CSRF checks, bot
 * signals, field validation/sanitisation and upload verification.
 *
 * Pure TypeScript with no side effects at import time, so the validators can be
 * shared by the client form (`components/ui/lead-form.tsx`) and the server
 * route (`app/api/submit/route.ts`).
 */

export const FORM_TYPES = ["project", "career", "partner", "callback", "consultation"] as const;
export type FormType = (typeof FORM_TYPES)[number];

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MIN_FILL_MS = 2000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/* ------------------------------------------------------------------------ */
/* Rate limiting                                                             */
/* ------------------------------------------------------------------------ */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  limit: number;
}

/** Sliding-window limiter with a bounded, LRU-ordered key map. */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private ops = 0;

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    readonly maxKeys = 10_000,
    private readonly pruneEvery = 256,
  ) {}

  /** Records a hit when allowed; denied attempts are not recorded. */
  check(key: string, now = Date.now()): RateLimitResult {
    this.ops += 1;
    if (this.ops % this.pruneEvery === 0) this.prune(now);

    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    // Delete + re-set moves the key to the most-recently-used end.
    this.hits.delete(key);

    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds, remaining: 0, limit: this.limit };
    }

    recent.push(now);
    this.hits.set(key, recent);
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.limit - recent.length),
      limit: this.limit,
    };
  }

  /** Drops keys whose hits have all expired. */
  prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, times] of this.hits) {
      if (times.length === 0 || times[times.length - 1] <= cutoff) this.hits.delete(key);
    }
  }

  get size(): number {
    return this.hits.size;
  }

  reset(): void {
    this.hits.clear();
    this.ops = 0;
  }
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

/** 5 submissions / 15 min per IP, 3 / 15 min per normalised email. */
export function createLeadRateLimiters() {
  return {
    ip: new SlidingWindowRateLimiter(5, FIFTEEN_MINUTES),
    email: new SlidingWindowRateLimiter(3, FIFTEEN_MINUTES),
  };
}

const IP_PATTERN = /^[0-9a-fA-F:.]{3,45}$/;

/**
 * Client IP from proxy headers. Only trustworthy when the platform/proxy
 * overwrites `x-forwarded-for` (e.g. Vercel, a configured reverse proxy).
 */
export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim() ?? "";
    if (IP_PATTERN.test(first)) return first;
  }
  const real = headers.get("x-real-ip")?.trim() ?? "";
  if (IP_PATTERN.test(real)) return real;
  return "unknown";
}

/** Lower-cases and strips `+tag` sub-addressing so trivial variants share a bucket. */
export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0) return trimmed;
  const local = trimmed.slice(0, at).split("+")[0] || trimmed.slice(0, at);
  return `${local}@${trimmed.slice(at + 1)}`;
}

/* ------------------------------------------------------------------------ */
/* Origin / CSRF                                                             */
/* ------------------------------------------------------------------------ */

export type OriginCheck = { ok: true } | { ok: false; reason: string };

export function checkOrigin(
  headers: Headers,
  opts: { siteUrl?: string; nodeEnv?: string } = {},
): OriginCheck {
  const source = headers.get("origin") ?? headers.get("referer");
  if (!source || source === "null") return { ok: false, reason: "missing_origin" };

  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return { ok: false, reason: "invalid_origin" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "invalid_origin" };
  }

  const allowedHosts = new Set<string>();
  for (const h of [headers.get("host"), headers.get("x-forwarded-host")?.split(",")[0]]) {
    if (h?.trim()) allowedHosts.add(h.trim().toLowerCase());
  }
  const siteUrl = opts.siteUrl ?? process.env.NEXT_PUBLIC_SITE_URL;
  if (siteUrl) {
    try {
      allowedHosts.add(new URL(siteUrl).host.toLowerCase());
    } catch {
      /* ignore malformed config */
    }
  }
  if (allowedHosts.has(url.host.toLowerCase())) return { ok: true };

  const env = opts.nodeEnv ?? process.env.NODE_ENV;
  if (env !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    return { ok: true };
  }
  return { ok: false, reason: "cross_origin" };
}

/* ------------------------------------------------------------------------ */
/* Bot signals                                                               */
/* ------------------------------------------------------------------------ */

export type BotCheck =
  | { ok: true }
  | {
      ok: false;
      reason: "honeypot" | "missing_timestamp" | "invalid_timestamp" | "too_fast";
      error: string;
    };

export function checkBotSignals(
  honeypot: unknown,
  formLoadedAt: unknown,
  now = Date.now(),
  minFillMs = MIN_FILL_MS,
): BotCheck {
  const generic = "We could not verify this submission. Please reload the page and try again.";
  if (typeof honeypot === "string" ? honeypot.trim() !== "" : honeypot != null) {
    return { ok: false, reason: "honeypot", error: generic };
  }
  if (typeof formLoadedAt !== "string" || formLoadedAt.trim() === "") {
    return { ok: false, reason: "missing_timestamp", error: generic };
  }
  const loaded = /^\d{1,16}$/.test(formLoadedAt.trim()) ? Number(formLoadedAt) : Number.NaN;
  if (!Number.isFinite(loaded) || loaded <= 0 || loaded > now + MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: "invalid_timestamp", error: generic };
  }
  if (now - loaded < minFillMs) {
    return {
      ok: false,
      reason: "too_fast",
      error: "That was quick! Please wait a moment and submit again.",
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------------ */
/* Field validation & sanitisation                                           */
/* ------------------------------------------------------------------------ */

export const FIELD_LIMITS = {
  name: 120,
  email: 254,
  phone: 30,
  company: 160,
  organisation: 160,
  city: 100,
  region: 20,
  service: 200,
  message: 5000,
  position: 120,
  experience: 100,
  skills: 500,
  portfolio: 500,
  role: 120,
  partnership: 100,
  preferredTime: 120,
  date: 10,
  time: 5,
} as const;

export type LeadField = keyof typeof FIELD_LIMITS;

const MULTILINE_FIELDS = new Set<LeadField>(["message"]);
const REGIONS = new Set(["India", "Global"]);
const PARTNERSHIPS = new Set([
  "Strategic Partnership",
  "Technology Alliance",
  "Channel Partnership",
  "Investor Conversation",
  "Other",
]);

// C0/C1 controls (minus \t \n \r, handled per field), zero-width space, bidi overrides, BOM.
// ZWJ/ZWNJ are kept because Indic scripts rely on them.
const UNSAFE_CHARS = new RegExp(
  "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]",
  "g",
);

export function sanitizeText(value: unknown, multiline = false): string {
  if (typeof value !== "string") return "";
  const cleaned = value.normalize("NFC").replace(UNSAFE_CHARS, "");
  const shaped = multiline
    ? cleaned.replace(/\r\n?/g, "\n").replace(/\n{4,}/g, "\n\n\n")
    : cleaned.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ");
  return shaped.trim();
}

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\p{Zs}.'’-]*$/u;
const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const PHONE_PATTERN = /^[0-9+\-\s()]+$/;

export function isFormType(value: unknown): value is FormType {
  return typeof value === "string" && (FORM_TYPES as readonly string[]).includes(value);
}

export function isSafeHttpUrl(value: string): boolean {
  if (value.length > FIELD_LIMITS.portfolio) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.includes(".") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export type LeadValidationFailure = {
  ok: false;
  error: string;
  fieldErrors?: Record<string, string>;
};
export type LeadValidationResult =
  | { ok: true; formType: FormType; data: Record<string, string> }
  | LeadValidationFailure;

export function validateLeadSubmission(
  raw: Record<string, unknown>,
  opts: { hasFile?: boolean } = {},
): LeadValidationResult {
  const formType = typeof raw.formType === "string" ? raw.formType.trim() : "";
  if (!isFormType(formType)) return { ok: false, error: "Invalid form type." };

  const data: Record<string, string> = {};
  const fieldErrors: Record<string, string> = {};

  for (const field of Object.keys(FIELD_LIMITS) as LeadField[]) {
    const value = raw[field];
    if (value == null || value === "") continue;
    if (typeof value !== "string") {
      fieldErrors[field] = "Invalid value.";
      continue;
    }
    if (field === "email" && /[\r\n<>]/.test(value)) {
      fieldErrors.email = "Enter a valid email address.";
      continue;
    }
    const clean = sanitizeText(value, MULTILINE_FIELDS.has(field));
    if (!clean) continue;
    if (clean.length > FIELD_LIMITS[field]) {
      fieldErrors[field] = `Must be ${FIELD_LIMITS[field]} characters or fewer.`;
      continue;
    }
    data[field] = clean;
  }

  const err = (field: string, message: string) => {
    if (!fieldErrors[field]) fieldErrors[field] = message;
  };

  const name = data.name ?? "";
  if (!name) err("name", "Please enter your name.");
  else if (name.length < 2) err("name", "Name must be at least 2 characters.");
  else if (!NAME_PATTERN.test(name)) err("name", "Name may only contain letters, spaces, . ' and -.");

  const email = data.email ?? "";
  if (!email) err("email", "Please enter your email address.");
  else if (!EMAIL_PATTERN.test(email)) err("email", "Enter a valid email address.");

  const phone = data.phone ?? "";
  const digits = phone.replace(/\D/g, "").length;
  if (!phone) err("phone", "Please enter your phone number.");
  else if (!PHONE_PATTERN.test(phone)) err("phone", "Phone may only contain digits, spaces, +, - and ( ).");
  else if (digits < 7 || digits > 20) err("phone", "Phone number must contain 7 to 20 digits.");

  if (data.portfolio && !isSafeHttpUrl(data.portfolio)) {
    err("portfolio", "Enter a valid link starting with https:// or http://.");
  }
  if (data.region && !REGIONS.has(data.region)) err("region", "Choose a valid region.");
  if (data.partnership && !PARTNERSHIPS.has(data.partnership)) {
    err("partnership", "Choose a valid partnership type.");
  }
  if (data.date && !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) err("date", "Enter a valid date.");
  if (data.time && !/^\d{2}:\d{2}$/.test(data.time)) err("time", "Enter a valid time.");

  if (formType === "partner" && !data.organisation) {
    err("organisation", "Please enter your organisation.");
  }
  if (formType === "career") {
    if (!data.position) err("position", "Please enter the position you are applying for.");
    if (!opts.hasFile) err("file", "Please attach your resume (PDF, DOC or DOCX).");
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, error: "Please correct the highlighted fields.", fieldErrors };
  }
  return { ok: true, formType, data };
}

/* ------------------------------------------------------------------------ */
/* File uploads                                                              */
/* ------------------------------------------------------------------------ */

const EXTENSION_MIME: Record<string, readonly string[]> = {
  pdf: ["application/pdf"],
  doc: ["application/msword"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  txt: ["text/plain"],
  png: ["image/png"],
  jpg: ["image/jpeg", "image/pjpeg"],
  jpeg: ["image/jpeg", "image/pjpeg"],
};

const PROJECT_EXTENSIONS = ["pdf", "doc", "docx", "txt", "png", "jpg", "jpeg"] as const;
const CAREER_EXTENSIONS = ["pdf", "doc", "docx"] as const;

export function allowedExtensionsFor(formType: FormType): readonly string[] {
  if (formType === "career") return CAREER_EXTENSIONS;
  if (formType === "project") return PROJECT_EXTENSIONS;
  return [];
}

export function getExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export type FileCheck =
  | { ok: true; ext: string; contentType: string; filename: string }
  | { ok: false; error: string };

/** Metadata-only check (usable in the browser before upload). */
export function validateFileMeta(
  file: { name: string; type: string; size: number },
  formType: FormType,
): FileCheck {
  const allowed = allowedExtensionsFor(formType);
  if (allowed.length === 0) return { ok: false, error: "Attachments are not accepted for this form." };
  if (file.size <= 0) return { ok: false, error: "The selected file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "File must be 4 MB or smaller." };

  const ext = getExtension(file.name);
  if (!allowed.includes(ext)) {
    return {
      ok: false,
      error: `Unsupported file type. Accepted: ${allowed.map((e) => e.toUpperCase()).join(", ")}.`,
    };
  }
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  const mimes = EXTENSION_MIME[ext];
  if (mime && mime !== "application/octet-stream" && !mimes.includes(mime)) {
    return { ok: false, error: "File type does not match its extension." };
  }
  return { ok: true, ext, contentType: mimes[0], filename: sanitizeFilename(file.name, ext) };
}

const SIGNATURES: Record<string, readonly number[]> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  doc: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], // OLE2
  docx: [0x50, 0x4b, 0x03, 0x04], // ZIP
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpg: [0xff, 0xd8, 0xff],
  jpeg: [0xff, 0xd8, 0xff],
};

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((b, i) => bytes[i] === b);
}

const TEXT_CONTROL = new RegExp("[\\u0000-\\u0008\\u000B\\u000E-\\u001F\\u007F]");

export function isPrintableUtf8(bytes: Uint8Array): boolean {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return !TEXT_CONTROL.test(text);
  } catch {
    return false;
  }
}

export function matchesMagicBytes(ext: string, bytes: Uint8Array): boolean {
  if (ext === "txt") return isPrintableUtf8(bytes);
  const signature = SIGNATURES[ext];
  return Boolean(signature) && startsWith(bytes, signature);
}

/** Full server-side check: metadata, actual byte length and magic bytes. */
export function validateUpload(
  file: { name: string; type: string; size: number; bytes: Uint8Array },
  formType: FormType,
): FileCheck {
  const meta = validateFileMeta(file, formType);
  if (!meta.ok) return meta;
  if (file.bytes.length === 0) return { ok: false, error: "The selected file is empty." };
  if (file.bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: "File must be 4 MB or smaller." };
  if (!matchesMagicBytes(meta.ext, file.bytes)) {
    return { ok: false, error: "File contents do not match its type." };
  }
  return meta;
}

/** ASCII-only, path-free, single-extension filename safe for mail headers. */
export function sanitizeFilename(name: string, ext = getExtension(name)): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 80);
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "");
  return `${stem || "attachment"}${safeExt ? `.${safeExt}` : ""}`;
}
