"use client";
import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { CONTACT_TOPICS } from "@/lib/contact";

type Errors = Partial<Record<"name" | "email" | "message" | "form", string>>;
const field = "w-full rounded-lg border border-[var(--mk-wire)] bg-[#0a1127] px-3.5 py-2.5 text-[15px] text-white placeholder:text-[#5d6a92] focus:border-[var(--mk-blue)] focus:outline-none";

export function ContactForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [errors, setErrors] = useState<Errors>({});

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const data = Object.fromEntries(fd.entries()) as Record<string, string>;
    const errs: Errors = {};
    if (!data.name?.trim()) errs.name = "Enter your name.";
    if (!/^\S+@\S+\.\S+$/.test(data.email ?? "")) errs.email = "Enter a valid email address so we can reply.";
    if ((data.message ?? "").trim().length < 10) errs.message = "Write at least a sentence (10 or more characters).";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setState("sending");
    try {
      const r = await fetch("/api/contact", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
      if (r.ok) return setState("sent");
      const j = await r.json().catch(() => ({}));
      setErrors({ form: r.status === 429 ? "You've sent several messages in the last hour. Try again later, or email us directly." : j.error ?? "The message wasn't sent. Check the fields and try again." });
    } catch {
      setErrors({ form: "The message wasn't sent because the connection failed. Check your internet connection and try again." });
    }
    setState("idle");
  }

  if (state === "sent") {
    return (
      <div className="flex flex-col items-start rounded-2xl border border-[var(--mk-line)] bg-[var(--mk-panel)] p-8" role="status">
        <CheckCircle2 className="h-8 w-8 text-[var(--mk-green)]" aria-hidden />
        <h2 className="display mt-4 text-2xl font-semibold text-white">Message sent</h2>
        <p className="mt-2 text-[#b7c0da]">Thanks for getting in touch. We&apos;ll reply to the email address you gave.</p>
        <button onClick={() => setState("idle")} className="mt-6 text-sm text-[#8db4ff] underline-offset-4 hover:underline">Send another message</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="rounded-2xl border border-[var(--mk-line)] bg-[var(--mk-panel)] p-6 sm:p-8" aria-label="Contact form">
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="c-name" className="mb-1.5 block text-sm font-medium text-white">Name</label>
          <input id="c-name" name="name" autoComplete="name" className={field} aria-invalid={!!errors.name} aria-describedby={errors.name ? "c-name-err" : undefined} />
          {errors.name && <p id="c-name-err" className="mt-1.5 text-sm text-[#ff9b9b]">{errors.name}</p>}
        </div>
        <div>
          <label htmlFor="c-email" className="mb-1.5 block text-sm font-medium text-white">Email</label>
          <input id="c-email" name="email" type="email" autoComplete="email" className={field} aria-invalid={!!errors.email} aria-describedby={errors.email ? "c-email-err" : undefined} />
          {errors.email && <p id="c-email-err" className="mt-1.5 text-sm text-[#ff9b9b]">{errors.email}</p>}
        </div>
        <div>
          <label htmlFor="c-company" className="mb-1.5 block text-sm font-medium text-white">Company <span className="font-normal text-[var(--mk-dim)]">(optional)</span></label>
          <input id="c-company" name="company" autoComplete="organization" className={field} />
        </div>
        <div>
          <label htmlFor="c-topic" className="mb-1.5 block text-sm font-medium text-white">What is it about?</label>
          <select id="c-topic" name="topic" defaultValue="sales" className={field}>
            {Object.entries(CONTACT_TOPICS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="c-message" className="mb-1.5 block text-sm font-medium text-white">Message</label>
          <textarea id="c-message" name="message" rows={6} placeholder="What would you like to automate, or what can we help with?" className={field} aria-invalid={!!errors.message} aria-describedby={errors.message ? "c-message-err" : undefined} />
          {errors.message && <p id="c-message-err" className="mt-1.5 text-sm text-[#ff9b9b]">{errors.message}</p>}
        </div>
        {/* honeypot for bots: hidden from people and screen readers */}
        <div className="hidden" aria-hidden>
          <label htmlFor="c-website">Website</label>
          <input id="c-website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
      </div>
      {errors.form && <p className="mt-5 rounded-lg bg-[#3a1520] px-3 py-2 text-sm text-[#ffb4b4]" role="alert">{errors.form}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button type="submit" disabled={state === "sending"} className="inline-flex items-center gap-2 rounded-lg bg-[var(--mk-blue)] px-5 py-3 font-medium text-white hover:bg-[#6a9dff] disabled:opacity-70">
          {state === "sending" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {state === "sending" ? "Sending…" : "Send message"}
        </button>
        <p className="text-sm text-[var(--mk-dim)]">We use your details only to reply. See our <a href="/privacy" className="text-[#8db4ff] underline-offset-4 hover:underline">privacy policy</a>.</p>
      </div>
    </form>
  );
}
