import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { createLogger } from "@ominiflow/shared";
import { publicRoute } from "@/lib/server/api";
import { sendMail } from "@/lib/server/mail";
import { siteInfo } from "@/lib/site";
import { CONTACT_TOPICS as TOPICS } from "@/lib/contact";

const log = createLogger("web.contact");

const schema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email address").max(200),
  company: z.string().trim().max(150).optional().or(z.literal("")),
  topic: z.enum(["sales", "support", "partnership", "other"]),
  message: z.string().trim().min(10, "Write at least a sentence (10+ characters)").max(5000),
  website: z.string().optional(), // honeypot: real people never fill this
});

/** Contact form: saved to the database, and emailed to CONTACT_EMAIL when it is set. */
export const POST = publicRoute({ limit: { key: "contact", limit: 5, windowSec: 3600 } }, async ({ body, ip, user }) => {
  const input = await body(schema);
  if (input.website) return { ok: true }; // bot: pretend success
  const msg = await prisma.contactMessage.create({
    data: { name: input.name, email: input.email, company: input.company || null, topic: input.topic, message: input.message, ip, userId: user?.id ?? null },
  });
  const to = siteInfo().email;
  if (to) {
    const text = `New message from the contact page\n\nName: ${input.name}\nEmail: ${input.email}\nCompany: ${input.company || "-"}\nTopic: ${TOPICS[input.topic]}\n\n${input.message}\n\n(id ${msg.id})`;
    await sendMail(to, `[Contact] ${TOPICS[input.topic]} — ${input.name}`, text).catch((e) => log.error("contact email failed", { error: (e as Error).message, id: msg.id }));
  }
  return { ok: true };
});
