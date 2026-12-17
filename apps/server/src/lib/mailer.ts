import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { loadEnv } from './env.js';
import { createLogger } from './logger.js';

const logger = createLogger();

let transporterInstance: Transporter | null = null;

export function getMailer() {
  if (transporterInstance) {
    return transporterInstance;
  }

  const env = loadEnv();
  if (env.SMTP_HOST && env.SMTP_PORT) {
    transporterInstance = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      auth:
        env.SMTP_USER && env.SMTP_PASS
          ? {
              user: env.SMTP_USER,
              pass: env.SMTP_PASS,
            }
          : undefined,
    });
  } else {
    // Fallback test/dummy transporter if SMTP not fully configured
    transporterInstance = nodemailer.createTransport({
      jsonTransport: true,
    });
  }

  return transporterInstance;
}

export async function sendEmail({
  to,
  subject,
  text,
  html,
}: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<void> {
  const env = loadEnv();
  const from = env.SMTP_FROM || 'noreply@tournaments.local';
  const mailer = getMailer();

  try {
    await mailer.sendMail({
      from,
      to,
      subject,
      text,
      html,
    });
    // Never log recipient email address, tokens, or links (PRV-001, FAC-016)
    logger.info('Email sent successfully');
  } catch (err) {
    logger.error('Failed to send email', { err: String(err) });
    throw err;
  }
}

/**
 * Send Slovak email verification message (ADM-001 AC1).
 */
export async function sendVerificationEmailSlovak(to: string, url: string): Promise<void> {
  const subject = 'Overenie emailovej adresy — Turnaje';
  const text = `Dobrý deň,\n\nProsím overte svoju emailovú adresu kliknutím na nasledujúci odkaz (platnosť odkazu je obmedzená):\n\n${url}\n\nS pozdravom,\nTím turnaja`;
  const html = `<p>Dobrý deň,</p><p>Prosím overte svoju emailovú adresu kliknutím na nasledujúci odkaz (platnosť odkazu je obmedzená):</p><p><a href="${url}">${url}</a></p><p>S pozdravom,<br>Tím turnaja</p>`;

  await sendEmail({ to, subject, text, html });
}

/**
 * Send Slovak password reset message (ADM-001 AC1).
 */
export async function sendPasswordResetSlovak(to: string, url: string): Promise<void> {
  const subject = 'Obnovenie hesla — Turnaje';
  const text = `Dobrý deň,\n\nPožiadali ste o obnovenie hesla. Kliknite na nasledujúci odkaz pre nastavenie nového hesla (platnosť odkazu je obmedzená):\n\n${url}\n\nAk ste o to nežiadali, tento email ignorujte.\n\nS pozdravom,\nTím turnaja`;
  const html = `<p>Dobrý deň,</p><p>Požiadali ste o obnovenie hesla. Kliknite na nasledujúci odkaz pre nastavenie nového hesla (platnosť odkazu je obmedzená):</p><p><a href="${url}">${url}</a></p><p>Ak ste o to nežiadali, tento email ignorujte.</p><p>S pozdravom,<br>Tím turnaja</p>`;

  await sendEmail({ to, subject, text, html });
}
