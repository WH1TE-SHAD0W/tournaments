import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { loadEnv, type ServerEnv } from './env.js';
import { createLogger, type Logger } from './logger.js';

export type EmailFailureCode = 'EMAIL_OFF' | 'EMAIL_SEND_FAILED';

/**
 * Raised when an email was not sent. Carries only a code, never an address,
 * a link or the transport's own message (those can contain the recipient).
 */
export class EmailDeliveryError extends Error {
  readonly code: EmailFailureCode;

  constructor(code: EmailFailureCode) {
    super(code);
    this.name = 'EmailDeliveryError';
    this.code = code;
  }
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type SmtpEnv = Pick<ServerEnv, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM'>;

/**
 * Transport options for the configured SMTP server, or null when email is off
 * (host and port are both required). Port 465 starts encrypted, so it needs
 * `secure`. Every other port must upgrade with STARTTLS (`requireTLS`): without
 * it Nodemailer falls back to plain text when the server offers no STARTTLS, and
 * the password and the reset link would travel readable. Only tests may allow
 * plain text, through `allowPlainText`; no setting does.
 */
export function buildTransportOptions(env: SmtpEnv, options: { allowPlainText?: boolean } = {}) {
  if (!env.SMTP_HOST || !env.SMTP_PORT) {
    return null;
  }
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    requireTLS: env.SMTP_PORT !== 465 && !options.allowPlainText,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    auth: env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  };
}

export interface MailServiceOptions {
  getEnv?: () => SmtpEnv;
  logger?: Logger;
  /** Tests only: let a local fake server without STARTTLS receive mail. */
  allowPlainText?: boolean;
}

/** Email sending that says the truth: no transport means a failure, never "sent". */
export function createMailService(options: MailServiceOptions = {}) {
  const getEnv = options.getEnv ?? loadEnv;
  const logger = options.logger ?? createLogger();
  const allowPlainText = options.allowPlainText ?? false;
  let transporter: Transporter | null = null;
  let announced = false;

  function isEnabled(): boolean {
    return buildTransportOptions(getEnv(), { allowPlainText }) !== null;
  }

  /**
   * Once per process: say whether email is configured and warn, by name, about
   * settings that do not fit together. Nothing has been tried against the SMTP
   * server, so it never says email works. Never prints a value.
   */
  function announceStatus(): void {
    if (announced) {
      return;
    }
    announced = true;
    const env = getEnv();
    if (isEnabled()) {
      logger.info('Email is configured; the SMTP server has not been tried yet');
      if (!env.SMTP_FROM) {
        logger.warn(
          'SMTP_FROM is not set; the sender address is a placeholder that mail servers refuse',
        );
      }
    } else {
      logger.warn('Email is off: SMTP_HOST and SMTP_PORT must both be set; no email will be sent');
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) {
      const missing = env.SMTP_USER ? 'SMTP_PASS' : 'SMTP_USER';
      logger.warn(`${missing} is not set while its pair is; no login will be sent`);
    }
  }

  async function sendEmail(message: EmailMessage): Promise<void> {
    const env = getEnv();
    const transportOptions = buildTransportOptions(env, { allowPlainText });
    if (!transportOptions) {
      // Never log the recipient, tokens or links (PRV-001, FAC-016).
      logger.error('Email not sent: email is off', { code: 'EMAIL_OFF' });
      throw new EmailDeliveryError('EMAIL_OFF');
    }
    transporter ??= nodemailer.createTransport(transportOptions);

    try {
      await transporter.sendMail({
        from: env.SMTP_FROM || 'noreply@tournaments.local',
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (err) {
      // The transport's message can hold the recipient address: log codes only.
      const e = err as { code?: unknown; responseCode?: unknown; command?: unknown };
      logger.error('Email not sent: the SMTP server refused or was not reachable', {
        code: 'EMAIL_SEND_FAILED',
        smtpCode: typeof e.code === 'string' ? e.code : undefined,
        smtpResponseCode: typeof e.responseCode === 'number' ? e.responseCode : undefined,
        smtpCommand: typeof e.command === 'string' ? e.command : undefined,
      });
      throw new EmailDeliveryError('EMAIL_SEND_FAILED');
    }
    logger.info('Email sent');
  }

  return { isEnabled, announceStatus, sendEmail };
}

const defaultMailService = createMailService();

export const sendEmail = defaultMailService.sendEmail;
export const announceEmailStatus = defaultMailService.announceStatus;

/**
 * Send an email for an account flow without letting a failure reach the caller.
 * Better Auth answers a reset or verification request the same way whether or not
 * the account exists; a thrown error would make the answer differ and reveal it.
 * The truth is in the log (sendEmail logs the failure). Returns whether it was sent.
 */
async function sendAccountEmail(message: EmailMessage): Promise<boolean> {
  try {
    await sendEmail(message);
    return true;
  } catch (err) {
    if (err instanceof EmailDeliveryError) {
      return false;
    }
    throw err;
  }
}

/** The app's name in the account e-mails (PLT-012 item 4, #1290). */
export const APP_BRAND = 'Choppa';

/** The Slovak e-mail verification message (ADM-001 AC1), branded Choppa (PLT-012 item 4). */
export function verificationEmail(url: string): { subject: string; text: string; html: string } {
  return {
    subject: `Overenie emailovej adresy — ${APP_BRAND}`,
    text: `Dobrý deň,\n\nProsím overte svoju emailovú adresu kliknutím na nasledujúci odkaz (platnosť odkazu je obmedzená):\n\n${url}\n\nS pozdravom,\nTím ${APP_BRAND}`,
    html: `<p>Dobrý deň,</p><p>Prosím overte svoju emailovú adresu kliknutím na nasledujúci odkaz (platnosť odkazu je obmedzená):</p><p><a href="${url}">${url}</a></p><p>S pozdravom,<br>Tím ${APP_BRAND}</p>`,
  };
}

/** The Slovak password reset message (ADM-001 AC1), branded Choppa (PLT-012 item 4). */
export function passwordResetEmail(url: string): { subject: string; text: string; html: string } {
  return {
    subject: `Obnovenie hesla — ${APP_BRAND}`,
    text: `Dobrý deň,\n\nPožiadali ste o obnovenie hesla. Kliknite na nasledujúci odkaz pre nastavenie nového hesla (platnosť odkazu je obmedzená):\n\n${url}\n\nAk ste o to nežiadali, tento email ignorujte.\n\nS pozdravom,\nTím ${APP_BRAND}`,
    html: `<p>Dobrý deň,</p><p>Požiadali ste o obnovenie hesla. Kliknite na nasledujúci odkaz pre nastavenie nového hesla (platnosť odkazu je obmedzená):</p><p><a href="${url}">${url}</a></p><p>Ak ste o to nežiadali, tento email ignorujte.</p><p>S pozdravom,<br>Tím ${APP_BRAND}</p>`,
  };
}

/**
 * Send Slovak email verification message (ADM-001 AC1).
 */
export async function sendVerificationEmailSlovak(to: string, url: string): Promise<boolean> {
  return sendAccountEmail({ to, ...verificationEmail(url) });
}

/**
 * Send Slovak password reset message (ADM-001 AC1).
 */
export async function sendPasswordResetSlovak(to: string, url: string): Promise<boolean> {
  return sendAccountEmail({ to, ...passwordResetEmail(url) });
}
