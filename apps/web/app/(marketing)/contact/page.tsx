import type { Metadata } from "next";
import { Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { siteInfo } from "@/lib/site";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = { title: "Contact", description: "Questions about plans, help with a workflow, or partnerships." };

export default function Contact() {
  const s = siteInfo();
  const details = [
    s.email && { icon: Mail, label: "Email", value: s.email, href: `mailto:${s.email}` },
    s.whatsapp && { icon: MessageCircle, label: "WhatsApp", value: `+${s.whatsapp.replace(/\D/g, "")}`, href: `https://wa.me/${s.whatsapp.replace(/\D/g, "")}` },
    s.phone && { icon: Phone, label: "Phone", value: s.phone, href: `tel:${s.phone.replace(/[^\d+]/g, "")}` },
    s.address && { icon: MapPin, label: "Address", value: s.address },
  ].filter(Boolean) as { icon: typeof Mail; label: string; value: string; href?: string }[];
  return (
    <div className="mx-auto grid max-w-6xl gap-14 px-5 py-16 sm:px-8 sm:py-24 md:grid-cols-[1fr_1.25fr]">
      <div>
        <h1 className="display text-[clamp(2.3rem,5vw,3.6rem)] font-semibold leading-[1.05] text-white">Talk to us</h1>
        <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-[#c4cbe0]">Ask about plans, get help with a workflow that isn&apos;t behaving, or tell us what you&apos;d like to automate. Your message goes straight to the team.</p>
        {details.length > 0 && (
          <ul className="mt-10 space-y-5">
            {details.map((d) => (
              <li key={d.label} className="flex items-start gap-3">
                <d.icon className="mt-0.5 h-5 w-5 shrink-0 text-[#8db4ff]" aria-hidden />
                <div>
                  <p className="text-sm text-[var(--mk-dim)]">{d.label}</p>
                  {d.href ? <a href={d.href} className="text-white underline-offset-4 hover:underline" {...(d.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{d.value}</a> : <p className="text-white">{d.value}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-10 max-w-[46ch] text-sm leading-relaxed text-[var(--mk-dim)]">Already using OminiFlow AI? Include your workspace name and, for a failing workflow, the execution number. It helps us find it quickly.</p>
      </div>
      <ContactForm />
    </div>
  );
}
