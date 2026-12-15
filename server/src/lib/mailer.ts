import { config } from '../config.js';
import { logger } from './logger.js';

/**
 * Sends the verification emails. Two implementations:
 *  - BrevoMailer: real email through Brevo's HTTPS API. (Render's free plan blocks
 *    SMTP ports, so an HTTPS API is the way to send mail from there.)
 *  - ConsoleMailer: prints the code to the server log, for local development.
 * Tests pass their own Mailer that just records the codes.
 */
export type CodePurpose = 'verify' | 'reset';

export interface Mailer {
  sendCode(to: { email: string; name: string }, code: string, purpose: CodePurpose): Promise<void>;
}

const subject = (code: string, purpose: CodePurpose) =>
  purpose === 'reset' ? `${code} is your GatorGroups password reset code` : `${code} is your GatorGroups code`;

const intro = (purpose: CodePurpose) =>
  purpose === 'reset' ? 'Your code to reset your GatorGroups password is' : 'Your GatorGroups verification code is';

const ignore = (purpose: CodePurpose) =>
  purpose === 'reset'
    ? "If you didn't ask to reset your password, you can ignore this email. Your password won't change."
    : "If you didn't sign up for GatorGroups, you can ignore this email.";

const text = (name: string, code: string, purpose: CodePurpose) =>
  `Hi ${name},\n\n${intro(purpose)} ${code}.\nIt expires in 15 minutes.\n\n${ignore(purpose)}`;

const html = (name: string, code: string, purpose: CodePurpose) => `
<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:440px;margin:auto;padding:24px;color:#0f172a">
  <h2 style="margin:0 0 12px;color:#0021A5">Gator<span style="color:#FA4616">Groups</span></h2>
  <p>Hi ${escapeHtml(name)},</p>
  <p>${intro(purpose)}:</p>
  <p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0">${code}</p>
  <p style="color:#475569">It expires in 15 minutes. ${ignore(purpose)}</p>
</div>`;

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export class BrevoMailer implements Mailer {
  constructor(
    private apiKey: string,
    private from: { email: string; name: string },
  ) {}

  async sendCode(to: { email: string; name: string }, code: string, purpose: CodePurpose) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: this.from,
        to: [to],
        subject: subject(code, purpose),
        textContent: text(to.name, code, purpose),
        htmlContent: html(to.name, code, purpose),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Brevo responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
  }
}

export class ConsoleMailer implements Mailer {
  async sendCode(to: { email: string }, code: string, purpose: CodePurpose) {
    logger.warn(`[email not configured] ${purpose === 'reset' ? 'password reset' : 'verification'} code for ${to.email}: ${code}`);
  }
}

export function createMailer(): Mailer {
  if (config.brevoApiKey) return new BrevoMailer(config.brevoApiKey, config.mailFrom);
  if (config.isProd) logger.warn('BREVO_API_KEY is not set: verification codes will only appear in the server log');
  return new ConsoleMailer();
}
