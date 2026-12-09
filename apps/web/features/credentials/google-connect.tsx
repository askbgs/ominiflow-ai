"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";

export const GOOGLE_SERVICE_OPTIONS = [
  { key: "sheets", label: "Google Sheets" },
  { key: "drive", label: "Google Drive" },
  { key: "gmail", label: "Gmail" },
  { key: "calendar", label: "Google Calendar" },
];

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** "Sign in with Google": opens Google consent in a popup and waits for the callback. */
export function GoogleConnect({ name, existingId, defaultServices, onConnected }: {
  name: string;
  existingId?: string;
  defaultServices?: string[];
  onConnected: (cred: { id: string; name: string; type: string }) => void;
}) {
  const { path } = useWorkspace();
  const [services, setServices] = useState<string[]>(defaultServices?.length ? defaultServices : ["sheets", "drive"]);
  const [advanced, setAdvanced] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState<string | null>(null);
  const stop = useRef<() => void>(() => undefined);
  useEffect(() => () => stop.current(), []);

  const connect = async () => {
    setError(null);
    // Open synchronously inside the click so pop-up blockers allow it.
    const popup = window.open("about:blank", "ominiflow-google", "width=520,height=680");
    try {
      const r = await api(path("/oauth/google/start"), {
        body: { services, name: name || undefined, credentialId: existingId, ...(advanced && clientId ? { clientId, clientSecret } : {}) },
      });
      setRedirectUri(r.redirectUri);
      if (popup) popup.location.href = r.url;
      else window.open(r.url, "_blank");
      setWaiting(true);

      let done = false;
      const finish = (m: { status: string; credentialId?: string; email?: string; message?: string; warning?: string }) => {
        if (done || m.status === "pending") return;
        done = true;
        stop.current();
        setWaiting(false);
        if (m.status === "done" && m.credentialId) {
          if (m.warning) toast.warning(m.warning, { duration: 10_000 });
          else toast.success(`Google connected${m.email ? ` as ${m.email}` : ""}`);
          onConnected({ id: m.credentialId, name: name || "Google", type: "googleOAuth2" });
        } else setError(m.message ?? "Google sign-in failed");
      };
      // Same-origin message from the callback page (works even when the popup loses its opener)
      const bc = "BroadcastChannel" in window ? new BroadcastChannel("ominiflow-oauth") : null;
      if (bc) bc.onmessage = (e) => e.data?.state === r.state && finish(e.data);
      const onMsg = (e: MessageEvent) => e.origin === location.origin && e.data?.state === r.state && finish(e.data);
      window.addEventListener("message", onMsg);
      // Fallback: ask the server every 2 s
      const timer = setInterval(async () => {
        try {
          finish(await api(path(`/oauth/google/result?state=${encodeURIComponent(r.state)}`)));
        } catch {
          /* keep polling */
        }
      }, 2000);
      const timeout = setTimeout(() => finish({ status: "error", message: "Sign-in timed out. Try again." }), 10 * 60_000);
      stop.current = () => {
        bc?.close();
        window.removeEventListener("message", onMsg);
        clearInterval(timer);
        clearTimeout(timeout);
      };
    } catch (e) {
      popup?.close();
      setError(errorMessages(e).join(" "));
    }
  };

  return (
    <div className="space-y-4">
      <Field label="Allow OminiFlow to use">
        <div className="grid grid-cols-2 gap-2">
          {GOOGLE_SERVICE_OPTIONS.map((s) => (
            <label key={s.key} className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-accent/50">
              <input type="checkbox" className="accent-primary" checked={services.includes(s.key)} onChange={(e) => setServices((v) => (e.target.checked ? [...v, s.key] : v.filter((x) => x !== s.key)))} />
              {s.label}
            </label>
          ))}
        </div>
      </Field>
      <button type="button" onClick={() => setAdvanced((a) => !a)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${advanced ? "rotate-180" : ""}`} /> Advanced: use my own Google OAuth client
      </button>
      {advanced && (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <Field label="Client ID"><Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="…apps.googleusercontent.com" /></Field>
          <Field label="Client secret"><Input type="password" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} /></Field>
          <p className="text-[11px] text-muted-foreground">
            Authorized redirect URI to add in Google Cloud Console: <code className="break-all">{redirectUri ?? `${typeof window !== "undefined" ? location.origin : ""}/api/oauth/google/callback`}</code>
          </p>
        </div>
      )}
      {error && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
      <Button type="button" className="w-full" variant="outline" disabled={!services.length || waiting} onClick={connect}>
        {waiting ? <><Loader2 className="animate-spin" /> Waiting for Google… finish in the popup</> : <><GoogleLogo /> {existingId ? "Reconnect with Google" : "Sign in with Google"}</>}
      </Button>
    </div>
  );
}
