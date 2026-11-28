/**
 * Lists the WhatsApp message templates and their Meta review status, and submits any that are missing.
 *
 *   pnpm whatsapp:templates              show each template's status on the WhatsApp Business Account
 *   pnpm whatsapp:templates --submit     also submit templates that are not on the account yet
 *   pnpm whatsapp:templates --print      print each template's text, to type into a provider's template builder
 *
 * With WHATSAPP_TEMPLATE_PARAMS=positional the bodies use {{1}}, {{2}}... in the order the site sends them.
 * Needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID (not for --print), plus WHATSAPP_API_URL when going
 * through a provider (Omnisutra: https://icpaas.in). The site URL is baked into the team alert's Open lead button,
 * so it must be the live https://loanspartner.in.
 */
import { siteConfig } from "../src/data/site-config";
import { TEMPLATE_LANGUAGE, positionalBody, templateCreatePayload, templateDefinitions, templateParamFormat, templateVariables, type TemplateDefinition } from "../src/lib/whatsapp/templates";

const token = process.env.WHATSAPP_ACCESS_TOKEN;
const waba = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
const version = process.env.WHATSAPP_GRAPH_VERSION || "v23.0";
const base = (process.env.WHATSAPP_API_URL || "https://graph.facebook.com").replace(/\/$/, "");
const siteUrl = siteConfig.url.replace(/\/$/, "");

async function graph(path: string, init?: RequestInit) {
  const res = await fetch(`${base}/${version}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; error_user_msg?: string } } & Record<string, unknown>;
  if (!res.ok) throw new Error(data.error?.error_user_msg || data.error?.message || `HTTP ${res.status}`);
  return data;
}

/** One template as it is typed into a builder: body, samples in order, footer and buttons. */
function print(t: TemplateDefinition) {
  const positional = templateParamFormat() === "positional";
  const names = templateVariables(t.body);
  console.log(`=== ${t.name} (Utility, English)\n\n${positional ? positionalBody(t.body) : t.body}\n`);
  names.forEach((n, i) => console.log(`  ${positional ? `{{${i + 1}}}` : `{{${n}}}`} ${n}: ${t.examples[n]}`));
  if (t.footer) console.log(`\nFooter: ${t.footer}`);
  for (const b of t.buttons) console.log(`Button: ${b.type} "${b.text}" ${b.type === "URL" ? `${b.url} (sample ${b.example})` : b.phone_number}`);
  console.log();
}

async function main() {
  if (!/^https:\/\//.test(siteUrl) || /vercel\.app|localhost/.test(siteUrl)) console.warn(`! The site URL is ${siteUrl}; team alert buttons will link there, not to https://loanspartner.in.`);
  const defs = templateDefinitions({ deskPhone: siteConfig.contact.phone, siteUrl });
  if (process.argv.includes("--print")) return defs.forEach(print);
  if (!token || !waba) throw new Error("Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID first.");

  const existing = (await graph(`${waba}/message_templates?fields=name,status,category,language,rejected_reason&limit=200`)) as {
    data?: { name: string; status: string; category: string; language: string; rejected_reason?: string }[];
  };
  const submit = process.argv.includes("--submit");

  for (const t of defs) {
    const found = existing.data?.find((e) => e.name === t.name && e.language === TEMPLATE_LANGUAGE);
    if (found) {
      const note = found.rejected_reason && found.rejected_reason !== "NONE" ? ` (${found.rejected_reason})` : "";
      console.log(`${found.status.padEnd(9)} ${t.name} [${found.category}]${note}`);
      continue;
    }
    if (!submit) {
      console.log(`MISSING   ${t.name} (run with --submit to send it for review)`);
      continue;
    }
    const created = (await graph(`${waba}/message_templates`, { method: "POST", body: JSON.stringify(templateCreatePayload(t)) })) as { status?: string; category?: string };
    console.log(`${String(created.status ?? "SUBMITTED").padEnd(9)} ${t.name} [${created.category ?? "UTILITY"}] submitted`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
