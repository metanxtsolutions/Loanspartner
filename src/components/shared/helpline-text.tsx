import { Fragment } from "react";

/**
 * Plain data text (guide paragraphs, bullets, glossary definitions) with the
 * fraud and complaint helplines made tappable. A number is linked only after
 * a word such as "helpline", "call" or "to", so a year like 1930 elsewhere in
 * the copy is left alone. The websites are linked wherever they appear.
 */
const PATTERN = /(?<=\b(?:helpline|call|calling|dial|to)\s)(1930|14448)\b|\b(cybercrime\.gov\.in|cms\.rbi\.org\.in)\b/g;

const linkClass = "text-brass-600 font-semibold underline underline-offset-4";

export function HelplineText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const start = m.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    const [match, phone, site] = m;
    parts.push(
      phone ? (
        <a key={start} href={`tel:${phone}`} className={linkClass}>
          {match}
        </a>
      ) : (
        <a key={start} href={`https://${site}`} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {match}
        </a>
      ),
    );
    last = start + match.length;
  }
  if (last === 0) return text;
  if (last < text.length) parts.push(text.slice(last));
  return <Fragment>{parts}</Fragment>;
}
