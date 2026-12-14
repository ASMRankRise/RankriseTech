"use client";

import { useEffect, useId, useState, type FormEvent, type ChangeEvent } from "react";
import { PRODUCTS, SERVICES_LIST } from "@/lib/site-content";
import {
  FIELD_LIMITS,
  validateFileMeta,
  validateLeadSubmission,
} from "@/lib/form-security";

export type LeadFormType =
  | "project"
  | "career"
  | "partner"
  | "callback"
  | "consultation";

function formatWait(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "a few minutes";
  if (seconds < 60) return `${Math.ceil(seconds)} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function toFieldErrors(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );
}

export function LeadForm({
  type = "project",
  initialContext,
}: {
  type?: LeadFormType;
  initialContext?: string;
}) {
  const idPrefix = useId();
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [statusKind, setStatusKind] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formLoadedAt, setFormLoadedAt] = useState<number>(0);

  useEffect(() => {
    setFormLoadedAt(Date.now());
  }, []);

  const errorId = (field: string) => `${idPrefix}-${field}-error`;
  const a11y = (field: string) => ({
    "aria-invalid": fieldErrors[field] ? true : undefined,
    "aria-describedby": fieldErrors[field] ? errorId(field) : undefined,
  });
  const renderError = (field: string, alert = false) =>
    fieldErrors[field] ? (
      <span id={errorId(field)} className="lead-form-error" role={alert ? "alert" : undefined}>
        {fieldErrors[field]}
      </span>
    ) : null;

  const clearFieldError = (e: FormEvent<HTMLFormElement>) => {
    const name = (e.target as HTMLInputElement).name;
    if (!name || name === "file" || !fieldErrors[name]) return;
    setFieldErrors(({ [name]: _removed, ...rest }) => rest);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const check = file ? validateFileMeta(file, type) : null;
    if (check && !check.ok) {
      setFieldErrors((prev) => ({ ...prev, file: check.error }));
      e.target.value = "";
    } else {
      setFieldErrors(({ file: _removed, ...rest }) => rest);
    }
  };

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    formData.set("formType", type);
    formData.set("formLoadedAt", String(formLoadedAt));

    const raw: Record<string, string> = {};
    formData.forEach((value, key) => {
      if (typeof value === "string" && !(key in raw)) raw[key] = value;
    });
    const file = formData.get("file");
    const hasFile = file instanceof File && file.size > 0;

    const errors: Record<string, string> = {};
    const validation = validateLeadSubmission(raw, { hasFile });
    if (!validation.ok) Object.assign(errors, validation.fieldErrors);
    if (hasFile && file instanceof File) {
      const fileCheck = validateFileMeta(file, type);
      if (!fileCheck.ok) errors.file = fileCheck.error;
    }
    if (!validation.ok && !validation.fieldErrors) {
      setStatusKind("error");
      setStatusMessage(validation.error);
      return;
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setStatusKind("error");
      setStatusMessage("Please correct the highlighted fields.");
      const first = Object.keys(errors)[0];
      requestAnimationFrame(() =>
        form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      );
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    setStatusMessage("Sending…");
    setStatusKind("sending");

    try {
      const res = await fetch("/api/submit", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429) {
        const wait = Number(data?.retryAfterSeconds ?? res.headers.get("Retry-After"));
        throw new Error(`Too many submissions. Please try again in ${formatWait(wait)}.`);
      }
      if (!res.ok) {
        const serverErrors = toFieldErrors(data?.fieldErrors);
        if (Object.keys(serverErrors).length > 0) setFieldErrors(serverErrors);
        throw new Error(data?.error || "Unable to send inquiry. Please call or WhatsApp us.");
      }
      setStatusKind("success");
      setStatusMessage("Thank you. Your details have been received.");
      setFieldErrors({});
      setFormLoadedAt(Date.now());
      form.reset();
    } catch (err) {
      setStatusKind("error");
      setStatusMessage(
        err instanceof Error
          ? err.message
          : "Unable to submit. Please call or WhatsApp us."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const companyField = type === "partner" ? "organisation" : "company";

  const submitLabels: Record<LeadFormType, string> = {
    career: "Submit Application",
    partner: "Start Conversation",
    callback: "Request Callback",
    consultation: "Request Consultation",
    project: "Discuss Your Project",
  };

  return (
    <form
      className="lead-form leadForm"
      onSubmit={handleSubmit}
      onInput={clearFieldError}
      encType="multipart/form-data"
      noValidate={false}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: "-10000px",
          top: "auto",
          width: 1,
          height: 1,
          overflow: "hidden",
        }}
      >
        <label htmlFor={`${idPrefix}-website`}>Leave this field empty</label>
        <input
          id={`${idPrefix}-website`}
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          defaultValue=""
        />
      </div>

      <div className="lead-form-grid formGrid">
        <div className="lead-form-field">
          <label htmlFor={`${idPrefix}-name`}>Name*</label>
          <input
            id={`${idPrefix}-name`}
            name="name"
            maxLength={FIELD_LIMITS.name}
            {...a11y("name")}
            required
            placeholder="Your full name"
            disabled={isSubmitting}
          />
          {renderError("name")}
        </div>

        {type !== "career" && (
          <div className="lead-form-field">
            <label htmlFor={`${idPrefix}-company`}>
              {type === "partner" ? "Organisation*" : "Company Name"}
            </label>
            <input
              id={`${idPrefix}-company`}
              name={companyField}
              required={type === "partner"}
              maxLength={FIELD_LIMITS[companyField]}
              {...a11y(companyField)}
              placeholder={
                type === "partner"
                  ? "Your organisation or firm"
                  : "Company or startup name"
              }
              disabled={isSubmitting}
            />
            {renderError(companyField)}
          </div>
        )}

        <div className="lead-form-field">
          <label htmlFor={`${idPrefix}-phone`}>Phone Number*</label>
          <input
            id={`${idPrefix}-phone`}
            name="phone"
            maxLength={FIELD_LIMITS.phone}
            {...a11y("phone")}
            type="tel"
            inputMode="tel"
            required
            placeholder="+91 90467 34673"
            disabled={isSubmitting}
          />
          {renderError("phone")}
        </div>

        <div className="lead-form-field">
          <label htmlFor={`${idPrefix}-email`}>Email*</label>
          <input
            id={`${idPrefix}-email`}
            name="email"
            maxLength={FIELD_LIMITS.email}
            {...a11y("email")}
            type="email"
            required
            placeholder="you@company.com"
            disabled={isSubmitting}
          />
          {renderError("email")}
        </div>

        <div className="lead-form-field">
          <label htmlFor={`${idPrefix}-city`}>City</label>
          <input
            id={`${idPrefix}-city`}
            name="city"
            maxLength={FIELD_LIMITS.city}
            {...a11y("city")}
            placeholder="e.g. Kolhapur, Pune, Mumbai"
            disabled={isSubmitting}
          />
          {renderError("city")}
        </div>

        {type === "project" && (
          <>
            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-region`}>Region</label>
              <select
                id={`${idPrefix}-region`}
                name="region"
                {...a11y("region")}
                defaultValue="India"
                disabled={isSubmitting}
              >
                <option value="India">India</option>
                <option value="Global">Global</option>
              </select>
              {renderError("region")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-service`}>Service Required</label>
              <select
                id={`${idPrefix}-service`}
                name="service"
                {...a11y("service")}
                defaultValue="Not Sure / Need Consultation"
                disabled={isSubmitting}
              >
                <option value="Not Sure / Need Consultation">
                  Not Sure / Need Consultation
                </option>
                <optgroup label="In-House Products">
                  {PRODUCTS.map((p) => (
                    <option key={p.id} value={`${p.name} (Product Demo)`}>
                      {p.name} (Product Demo)
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Engineering &amp; AI Services">
                  {SERVICES_LIST.map((s) => (
                    <option key={s.slug} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              {renderError("service")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-file`}>
                Requirement Document (max 4 MB)
              </label>
              <input
                id={`${idPrefix}-file`}
                name="file"
                type="file"
                accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg"
                onChange={handleFileChange}
                {...a11y("file")}
                disabled={isSubmitting}
              />
              <span className="lead-form-note">
                Accepted: PDF, DOC, DOCX, TXT, PNG, JPG (maximum 4 MB).
              </span>
              {renderError("file", true)}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-message`}>Brief Requirement</label>
              <textarea
                id={`${idPrefix}-message`}
                name="message"
                maxLength={FIELD_LIMITS.message}
                {...a11y("message")}
                rows={5}
                defaultValue={initialContext ? `Discussion focus: ${initialContext}\n\n` : ""}
                placeholder="Describe your project, bottleneck, or what you want to build/automate..."
                disabled={isSubmitting}
              />
              {renderError("message")}
            </div>
          </>
        )}

        {type === "career" && (
          <>
            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-position`}>Position Applied For*</label>
              <input
                id={`${idPrefix}-position`}
                name="position"
                maxLength={FIELD_LIMITS.position}
                {...a11y("position")}
                required
                placeholder="e.g. Full-Stack Engineer, AI Specialist"
                disabled={isSubmitting}
              />
              {renderError("position")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-experience`}>Experience</label>
              <input
                id={`${idPrefix}-experience`}
                name="experience"
                maxLength={FIELD_LIMITS.experience}
                {...a11y("experience")}
                placeholder="e.g. 3 years, Senior, Fresher"
                disabled={isSubmitting}
              />
              {renderError("experience")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-skills`}>Skills</label>
              <input
                id={`${idPrefix}-skills`}
                name="skills"
                maxLength={FIELD_LIMITS.skills}
                {...a11y("skills")}
                placeholder="e.g. React, Next.js, Node.js, Python, TypeScript"
                disabled={isSubmitting}
              />
              {renderError("skills")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-portfolio`}>
                LinkedIn / Portfolio URL
              </label>
              <input
                id={`${idPrefix}-portfolio`}
                name="portfolio"
                maxLength={FIELD_LIMITS.portfolio}
                {...a11y("portfolio")}
                type="url"
                placeholder="https://linkedin.com/in/... or portfolio link"
                disabled={isSubmitting}
              />
              {renderError("portfolio")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-career-file`}>Resume* (max 4 MB)</label>
              <input
                id={`${idPrefix}-career-file`}
                name="file"
                type="file"
                accept=".pdf,.doc,.docx"
                required
                onChange={handleFileChange}
                {...a11y("file")}
                disabled={isSubmitting}
              />
              <span className="lead-form-note">
                Accepted: PDF, DOC, DOCX (maximum 4 MB).
              </span>
              {renderError("file", true)}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-message`}>Short Message</label>
              <textarea
                id={`${idPrefix}-message`}
                name="message"
                maxLength={FIELD_LIMITS.message}
                {...a11y("message")}
                rows={4}
                placeholder="Introduce yourself, your background, or what drives you..."
                disabled={isSubmitting}
              />
              {renderError("message")}
            </div>
          </>
        )}

        {type === "partner" && (
          <>
            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-role`}>Role / Title</label>
              <input
                id={`${idPrefix}-role`}
                name="role"
                maxLength={FIELD_LIMITS.role}
                {...a11y("role")}
                placeholder="e.g. Managing Director, Founder, Tech Lead"
                disabled={isSubmitting}
              />
              {renderError("role")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-partnership`}>Partnership Type</label>
              <select
                id={`${idPrefix}-partnership`}
                name="partnership"
                {...a11y("partnership")}
                defaultValue="Strategic Partnership"
                disabled={isSubmitting}
              >
                <option value="Strategic Partnership">Strategic Partnership</option>
                <option value="Technology Alliance">Technology Alliance</option>
                <option value="Channel Partnership">Channel Partnership</option>
                <option value="Investor Conversation">Investor Conversation</option>
                <option value="Other">Other</option>
              </select>
              {renderError("partnership")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-message`}>Message</label>
              <textarea
                id={`${idPrefix}-message`}
                name="message"
                maxLength={FIELD_LIMITS.message}
                {...a11y("message")}
                rows={5}
                placeholder="Describe your organisation and the collaboration you have in mind..."
                disabled={isSubmitting}
              />
              {renderError("message")}
            </div>
          </>
        )}

        {type === "callback" && (
          <>
            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-time`}>Preferred Calling Time</label>
              <input
                id={`${idPrefix}-time`}
                name="preferredTime"
                maxLength={FIELD_LIMITS.preferredTime}
                {...a11y("preferredTime")}
                placeholder="e.g. Today between 3-5 PM, Tomorrow morning"
                disabled={isSubmitting}
              />
              {renderError("preferredTime")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-service`}>Service Required</label>
              <select
                id={`${idPrefix}-service`}
                name="service"
                {...a11y("service")}
                defaultValue="Not Sure / Need Consultation"
                disabled={isSubmitting}
              >
                <option value="Not Sure / Need Consultation">
                  Not Sure / Need Consultation
                </option>
                <optgroup label="In-House Products">
                  {PRODUCTS.map((p) => (
                    <option key={p.id} value={`${p.name} (Product Demo)`}>
                      {p.name} (Product Demo)
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Engineering &amp; AI Services">
                  {SERVICES_LIST.map((s) => (
                    <option key={s.slug} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              {renderError("service")}
            </div>
          </>
        )}

        {type === "consultation" && (
          <>
            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-service`}>Service Required</label>
              <select
                id={`${idPrefix}-service`}
                name="service"
                {...a11y("service")}
                defaultValue="Not Sure / Need Consultation"
                disabled={isSubmitting}
              >
                <option value="Not Sure / Need Consultation">
                  Not Sure / Need Consultation
                </option>
                <optgroup label="In-House Products">
                  {PRODUCTS.map((p) => (
                    <option key={p.id} value={`${p.name} (Product Demo)`}>
                      {p.name} (Product Demo)
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Engineering &amp; AI Services">
                  {SERVICES_LIST.map((s) => (
                    <option key={s.slug} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              {renderError("service")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-date`}>Preferred Date</label>
              <input
                id={`${idPrefix}-date`}
                name="date"
                {...a11y("date")}
                type="date"
                disabled={isSubmitting}
              />
              {renderError("date")}
            </div>

            <div className="lead-form-field">
              <label htmlFor={`${idPrefix}-pref-time`}>Preferred Time</label>
              <input
                id={`${idPrefix}-pref-time`}
                name="time"
                {...a11y("time")}
                type="time"
                disabled={isSubmitting}
              />
              {renderError("time")}
            </div>

            <div className="lead-form-field lead-form-span-2 span2">
              <label htmlFor={`${idPrefix}-message`}>Brief Requirement</label>
              <textarea
                id={`${idPrefix}-message`}
                name="message"
                maxLength={FIELD_LIMITS.message}
                {...a11y("message")}
                rows={4}
                placeholder="Tell us what you would like to consult with our engineering team on..."
                disabled={isSubmitting}
              />
              {renderError("message")}
            </div>
          </>
        )}
      </div>

      <button
        className="lead-form-submit button button-primary"
        type="submit"
        disabled={isSubmitting}
      >
        {isSubmitting ? "Sending…" : submitLabels[type]}
      </button>

      {statusMessage && (
        <p
          className={`lead-form-status formStatus${
            statusKind === "success"
              ? " is-success"
              : statusKind === "error"
                ? " is-error"
                : ""
          }`}
          role={statusKind === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {statusMessage}
        </p>
      )}
    </form>
  );
}

export default LeadForm;
