"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Logo } from "@/components/logo";

interface FormDef { title: string; description: string; fields: { label: string; name: string; type: string; required?: boolean; options?: string[] }[]; successMessage: string }

/** Public hosted form for the Form Submission trigger. */
export default function PublicForm() {
  const { path } = useParams<{ path: string }>();
  const [form, setForm] = useState<FormDef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    fetch(`/api/forms/${path}`).then(async (r) => { const d = await r.json(); if (r.ok) setForm(d); else setError(d.error); });
  }, [path]);
  return (
    <div className="min-h-screen bg-muted/40 px-4 py-12">
      <div className="mx-auto max-w-lg rounded-2xl border bg-card p-8 shadow-soft">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {done ? (
          <div className="py-8 text-center"><CheckCircle2 className="mx-auto h-10 w-10 text-success" /><p className="mt-4 font-medium">{done}</p></div>
        ) : form && (
          <>
            <h1 className="text-xl font-semibold">{form.title}</h1>
            {form.description && <p className="mt-1 text-sm text-muted-foreground">{form.description}</p>}
            <form className="mt-6 space-y-4" onSubmit={async (e) => {
              e.preventDefault(); setLoading(true); setFieldErrors({}); setError(null);
              const r = await fetch(`/api/forms/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
              const d = await r.json(); setLoading(false);
              if (r.ok) setDone(d.message); else { setError(d.error); setFieldErrors(d.fields ?? {}); }
            }}>
              {form.fields.map((f) => (
                <Field key={f.name} htmlFor={`f-${f.name}`} label={`${f.label}${f.required ? " *" : ""}`} error={fieldErrors[f.name]}>
                  {f.type === "textarea" ? <Textarea id={`f-${f.name}`} name={f.name} required={f.required} value={values[f.name] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
                  : f.type === "select" ? <NativeSelect id={`f-${f.name}`} name={f.name} required={f.required} value={values[f.name] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}><option value="">Select…</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</NativeSelect>
                  : <Input id={`f-${f.name}`} name={f.name} type={f.type === "email" ? "email" : f.type === "number" ? "number" : "text"} required={f.required} value={values[f.name] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />}
                </Field>
              ))}
              <Button className="w-full" variant="navy" loading={loading}>Submit</Button>
            </form>
          </>
        )}
      </div>
      <div className="mt-6 flex justify-center opacity-60"><Logo /></div>
    </div>
  );
}
