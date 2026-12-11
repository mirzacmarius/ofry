// Email, off until it is configured. Set in Convex (Settings → Environment Variables):
//   RESEND_API_KEY   an API key from resend.com
//   EMAIL_FROM       the sender, on a domain verified there, e.g. "Ofry <noreply@ofry.ro>"
//   SITE_NAME        optional, the name in subjects and footers (default "Ofry")
// Without the first two nothing is sent and nothing is scheduled, and the app hides what needs
// email (password reset, address confirmation, the email switch in the account).

const RESEND_URL = "https://api.resend.com/emails";
const BRAND = "#5b3fe4";

export function emailConfig() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  return key && from ? { key, from } : null;
}

export const emailEnabled = () => emailConfig() !== null;

/** A chat message is emailed only if it is still unread this long after it was sent (emails.ts). */
export const MESSAGE_EMAIL_DELAY_MS = 3 * 60 * 1000;

export const siteName = () => process.env.SITE_NAME ?? "Ofry";

/** The web app's address for a path, for links in emails. */
export const siteUrl = (path: string) => `${(process.env.SITE_URL ?? "").replace(/\/$/, "")}${path}`;

export type Email = {
  to: string;
  subject: string;
  heading: string;
  /** Paragraphs of plain text. */
  lines: string[];
  action?: { label: string; url: string };
  /** One press stops these emails; also sent as the List-Unsubscribe header. */
  unsubscribeUrl?: string;
};

/** For text placed in HTML, attributes included. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** One line, at most `max` characters, for a subject or a preview. */
export function clip(text: string, max: number) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

export function renderEmail(e: Email) {
  const name = siteName();
  const footer = e.unsubscribeUrl
    ? `Primești acest email pentru că ai un cont pe ${name}.`
    : `Dacă nu tu ai cerut acest email, îl poți ignora.`;
  const text = [
    e.heading,
    "",
    ...e.lines,
    ...(e.action ? ["", `${e.action.label}: ${e.action.url}`] : []),
    "",
    footer,
    ...(e.unsubscribeUrl ? [`Nu mai vreau emailuri: ${e.unsubscribeUrl}`] : []),
  ].join("\n");
  const html = `<!doctype html><html lang="ro"><body style="margin:0;padding:24px;background:#f3f4f9;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#151628">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px">
<p style="margin:0 0 20px;font-size:18px;font-weight:700;color:${BRAND}">${escapeHtml(name)}</p>
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${escapeHtml(e.heading)}</h1>
${e.lines.map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escapeHtml(line)}</p>`).join("\n")}
${e.action ? `<p style="margin:20px 0 4px"><a href="${escapeHtml(e.action.url)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:999px">${escapeHtml(e.action.label)}</a></p>` : ""}
</div>
<p style="max-width:520px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#6b6d80;text-align:center">${escapeHtml(footer)}${e.unsubscribeUrl ? ` <a href="${escapeHtml(e.unsubscribeUrl)}" style="color:#6b6d80">Nu mai vreau emailuri</a>` : ""}</p>
</body></html>`;
  return { html, text };
}

/** Sends through Resend. Does nothing when email is not configured; throws when Resend refuses. */
export async function deliver(e: Email) {
  const config = emailConfig();
  if (!config) return;
  const { html, text } = renderEmail(e);
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: config.from,
      to: [e.to],
      subject: clip(e.subject, 150),
      html,
      text,
      ...(e.unsubscribeUrl
        ? {
            headers: {
              "List-Unsubscribe": `<${e.unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }
        : {}),
    }),
  });
  if (!response.ok) throw new Error(`Email not sent (${response.status}): ${clip(await response.text(), 300)}`);
}

/**
 * For a sign-in email (password reset, address confirmation): a failure is logged, never thrown,
 * so a provider outage cannot fail the sign-up or reveal whether an address has an account.
 */
export async function deliverQuietly(e: Email) {
  try {
    await deliver(e);
  } catch (error) {
    console.error(error);
  }
}

export const resetPasswordEmail = (to: string, token: string): Email => ({
  to,
  subject: `Resetează parola contului ${siteName()}`,
  heading: "Alege o parolă nouă",
  lines: ["Ai cerut resetarea parolei. Linkul este valabil o oră și poate fi folosit o singură dată."],
  action: { label: "Resetează parola", url: siteUrl(`/reset-password?token=${encodeURIComponent(token)}`) },
});

export const verifyEmailEmail = (to: string, token: string): Email => ({
  to,
  subject: `Confirmă adresa de email pentru ${siteName()}`,
  heading: "Confirmă adresa de email",
  lines: ["Confirmă că adresa este a ta. Cumpărătorii și vânzătorii au mai multă încredere într-un cont confirmat."],
  action: { label: "Confirmă adresa", url: siteUrl(`/verify-email?token=${encodeURIComponent(token)}`) },
});

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Signs a user id for the unsubscribe link, so nobody can switch off someone else's emails. */
export async function unsubscribeToken(userId: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set.");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`unsubscribe:${userId}`)));
}

export const unsubscribeUrl = async (userId: string) =>
  `${process.env.CONVEX_SITE_URL ?? ""}/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${await unsubscribeToken(userId)}`;
