/*
 * WhatsApp message templates for website leads. Each one must be approved by Meta (category UTILITY) before it can
 * be sent; Console > Settings > WhatsApp, or `pnpm whatsapp:templates`, checks and submits them from these
 * definitions. Changing a body means a new name (_v2), because Meta reviews every wording change and live sending
 * must keep using the approved version.
 *
 * Kept free of "server-only" so the CLI scripts can print and submit the same definitions the site sends.
 */

export const TEMPLATE_LANGUAGE = "en";

export type TemplateButton =
  | { type: "URL"; text: string; url: string; example?: string }
  | { type: "PHONE_NUMBER"; text: string; phone_number: string };

export type TemplateDefinition = {
  name: string;
  body: string;
  footer?: string;
  buttons: TemplateButton[];
  examples: Record<string, string>;
};

/** The desk number and site address baked into the approved templates; resubmit as _v2 if they change. */
export type TemplateContext = { deskPhone: string; siteUrl: string };

export const TEMPLATE_NAMES = {
  enquiryReceived: "lp_enquiry_received_v1",
  partnerReceived: "lp_partner_application_received_v1",
  teamNewLead: "lp_team_new_lead_v1",
} as const;

const FOOTER = "Reply STOP to stop these WhatsApp updates";

export function templateDefinitions(ctx: TemplateContext): TemplateDefinition[] {
  const desk = `+${ctx.deskPhone.replace(/\D/g, "")}`;
  return [
    {
      name: TEMPLATE_NAMES.enquiryReceived,
      body:
        "Hello {{customer_name}},\n\nThank you for contacting LoansPartner. We have received your {{loan_type}} enquiry. Your reference is {{reference}}.\n\n" +
        "A credit manager will call you within one working day, between 9:30 am and 6 pm, Monday to Saturday.\n\n" +
        "LoansPartner never asks borrowers for a fee or an advance payment to get a loan approved.\n\nTeam LoansPartner",
      footer: FOOTER,
      buttons: [{ type: "PHONE_NUMBER", text: "Call the credit desk", phone_number: desk }],
      examples: { customer_name: "Rahul Das", loan_type: "Personal Loan", reference: "LP-1A2B3C4D" },
    },
    {
      name: TEMPLATE_NAMES.partnerReceived,
      body:
        "Hello {{partner_name}},\n\nThank you for applying to the LoansPartner partner programme. We have received your application. Your reference is {{reference}}.\n\n" +
        "A partner manager will call you within one working day to take you through onboarding and KYC.\n\nTeam LoansPartner",
      footer: FOOTER,
      buttons: [{ type: "PHONE_NUMBER", text: "Call us", phone_number: desk }],
      examples: { partner_name: "Priya Sen", reference: "LP-5E6F7A8B" },
    },
    {
      name: TEMPLATE_NAMES.teamNewLead,
      body:
        "A new {{lead_type}} has come in from the LoansPartner website.\n\n" +
        "Reference: {{reference}}\nName: {{customer_name}}\nMobile: {{mobile}}\nCity: {{city}}\nRequirement: {{requirement}}\nSource: {{source}}\n\n" +
        "Please call within one working day, then update the lead status in the LoansPartner console. Tap Open lead below to see everything they told us.",
      buttons: [
        {
          type: "URL",
          text: "Open lead",
          url: `${ctx.siteUrl}/console/leads/{{1}}`,
          example: `${ctx.siteUrl}/console/leads/cmg1a2b3c0000abcd1234efgh`,
        },
      ],
      examples: {
        lead_type: "loan enquiry",
        reference: "LP-1A2B3C4D",
        customer_name: "Rahul Das",
        mobile: "+91 98300 12345",
        city: "Kolkata",
        requirement: "Personal Loan, ₹5,00,000",
        source: "hero form, /personal-loan",
      },
    },
  ];
}

/*
 * Named variables ({{customer_name}}) are Meta's default. A provider whose template builder only numbers them
 * ({{1}}, {{2}}...), such as Omnisutra, needs WHATSAPP_TEMPLATE_PARAMS=positional: the template must then number
 * its variables in order of first appearance in the bodies above; positionalBody() gives the exact text.
 */
export type TemplateParamFormat = "named" | "positional";

export function templateParamFormat(): TemplateParamFormat {
  return process.env.WHATSAPP_TEMPLATE_PARAMS === "positional" ? "positional" : "named";
}

/** A body's variable names in order of first appearance: what {{1}}, {{2}}... stand for in a positional template. */
export function templateVariables(body: string) {
  return [...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))];
}

/** The body with its named variables replaced by {{1}}, {{2}}... in order of first appearance. */
export function positionalBody(body: string) {
  const order = templateVariables(body);
  return body.replace(/\{\{(\w+)\}\}/g, (_, name: string) => `{{${order.indexOf(name) + 1}}}`);
}

/** Variable order of a template by name, from its definition. Stored params can't give it: JSON keeps no key order. */
export function variableOrder(template: string) {
  const def = templateDefinitions({ deskPhone: "", siteUrl: "" }).find((d) => d.name === template);
  return def ? templateVariables(def.body) : [];
}

/** Body of the Cloud API "create message template" request for one definition. */
export function templateCreatePayload(t: TemplateDefinition, format: TemplateParamFormat = templateParamFormat()) {
  const names = templateVariables(t.body);
  const positional = format === "positional";
  return {
    name: t.name,
    language: TEMPLATE_LANGUAGE,
    category: "UTILITY",
    parameter_format: positional ? "POSITIONAL" : "NAMED",
    components: [
      positional
        ? { type: "BODY", text: positionalBody(t.body), example: { body_text: [names.map((n) => t.examples[n])] } }
        : { type: "BODY", text: t.body, example: { body_text_named_params: names.map((n) => ({ param_name: n, example: t.examples[n] })) } },
      ...(t.footer ? [{ type: "FOOTER", text: t.footer }] : []),
      {
        type: "BUTTONS",
        buttons: t.buttons.map((b) => (b.type === "URL" ? { type: "URL", text: b.text, url: b.url, ...(b.example ? { example: [b.example] } : {}) } : b)),
      },
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Building the messages for a website lead                            */
/* ------------------------------------------------------------------ */

export type TemplateMessage = { template: string; params: Record<string, string>; buttonParam?: string };

export type LeadKind = "LOAN_ENQUIRY" | "CALLBACK" | "PARTNER_INTEREST" | "CONTACT";

/** What the message builders need from a WebsiteLead, with product slugs already turned into names. */
export type LeadForMessage = {
  id: string; // WebsiteLead.id, the console URL
  leadId: string; // the pipeline uuid
  kind: LeadKind;
  name: string | null;
  phone: string | null;
  city: string | null;
  productName: string | null;
  amount: number | null;
  source: string | null;
  page: string | null;
  partnerProducts: string[]; // product names a partner wants to sell
  subject: string | null; // contact form
};

/**
 * Meta rejects values with line breaks, tabs or long runs of spaces, and every value must be non-empty, so
 * visitor-typed text is flattened to one line and blanks get a fallback.
 */
export function cleanParam(value: string | null | undefined, fallback: string, max = 120) {
  const flat = (value ?? "").replace(/\s+/g, " ").trim();
  return (flat || fallback).slice(0, max).trim();
}

/** 10-digit Indian mobile (or 91/0-prefixed) to 91XXXXXXXXXX, the format WhatsApp expects. */
export function toWhatsAppNumber(input: string) {
  const digits = input.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

/** 91XXXXXXXXXX from a webhook to the 10 digits stored on leads. */
export function fromWhatsAppNumber(waId: string) {
  const digits = waId.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
}

export function displayMobile(tenDigits: string) {
  return /^\d{10}$/.test(tenDigits) ? `+91 ${tenDigits.slice(0, 5)} ${tenDigits.slice(5)}` : tenDigits;
}

/** Short reference the customer and the team can both quote: LP- and the first 8 characters of the pipeline uuid. */
export function leadReference(leadId: string) {
  return `LP-${leadId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

const inr = (n: number) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n)}`;

const KIND_LABELS: Record<LeadKind, string> = {
  LOAN_ENQUIRY: "loan enquiry",
  CALLBACK: "callback request",
  PARTNER_INTEREST: "partner application",
  CONTACT: "contact message",
};

function requirement(l: LeadForMessage) {
  switch (l.kind) {
    case "LOAN_ENQUIRY":
    case "CALLBACK":
      return [l.productName, l.amount ? inr(l.amount) : ""].filter(Boolean).join(", ");
    case "PARTNER_INTEREST":
      return l.partnerProducts.length ? `Wants to sell ${l.partnerProducts.join(", ")}` : "";
    case "CONTACT":
      return l.subject ?? "";
  }
}

function source(l: LeadForMessage) {
  let path = "";
  try {
    path = l.page ? new URL(l.page).pathname : "";
  } catch {}
  return [l.source ? `${l.source} form` : "", path].filter(Boolean).join(", ");
}

/** The confirmation to the person who enquired, or null when there is none (contact messages are answered by email). */
export function customerMessage(l: LeadForMessage): TemplateMessage | null {
  const reference = leadReference(l.leadId);
  if (l.kind === "PARTNER_INTEREST") {
    return { template: TEMPLATE_NAMES.partnerReceived, params: { partner_name: cleanParam(l.name, "there", 60), reference } };
  }
  if (l.kind === "LOAN_ENQUIRY" || l.kind === "CALLBACK") {
    return {
      template: TEMPLATE_NAMES.enquiryReceived,
      params: { customer_name: cleanParam(l.name, "there", 60), loan_type: cleanParam(l.productName, "loan", 60), reference },
    };
  }
  return null;
}

/** The alert to the team, with an Open lead button to the lead in the console. */
export function teamMessage(l: LeadForMessage, { repeat = false } = {}): TemplateMessage {
  return {
    template: TEMPLATE_NAMES.teamNewLead,
    params: {
      lead_type: `${repeat ? "repeat " : ""}${KIND_LABELS[l.kind]}`,
      reference: leadReference(l.leadId),
      customer_name: cleanParam(l.name, "Not given", 60),
      mobile: l.phone ? displayMobile(l.phone) : "Not given",
      city: cleanParam(l.city, "Not given", 60),
      requirement: cleanParam(requirement(l), "Not specified"),
      source: cleanParam(source(l), "Website"),
    },
    buttonParam: l.id,
  };
}
