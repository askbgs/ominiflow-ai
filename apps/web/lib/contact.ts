export const CONTACT_TOPICS = { sales: "Plans and pricing", support: "Help with my account or a workflow", partnership: "Agency or partnership", other: "Something else" } as const;
export type ContactTopic = keyof typeof CONTACT_TOPICS;
