/**
 * Public company details shown on the marketing pages (About, Contact, Privacy, footer).
 * Set them with environment variables; anything left empty is simply not shown.
 */
export function siteInfo() {
  return {
    name: process.env.SITE_COMPANY_NAME || "OminiFlow AI",
    /** Receives contact-form messages and is shown on Contact / Privacy. */
    email: process.env.CONTACT_EMAIL || "",
    phone: process.env.CONTACT_PHONE || "",
    whatsapp: process.env.CONTACT_WHATSAPP || "", // digits with country code, e.g. 94771234567
    address: process.env.CONTACT_ADDRESS || "",
    retentionDays: Number(process.env.EXECUTION_DATA_RETENTION_DAYS || 30),
  };
}
