import { createServer, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { user } from '../modules/auth/schema.js';
import { createAuth } from '../modules/auth/auth.js';
import { createTestDatabase } from './test-db.js';
import {
  EmailDeliveryError,
  buildTransportOptions,
  createMailService,
  passwordResetEmail,
  sendPasswordResetSlovak,
  sendVerificationEmailSlovak,
  verificationEmail,
} from './mailer.js';
import { loadEnv } from './env.js';
import { createLogger } from './logger.js';

function collectingLogger() {
  const lines: string[] = [];
  return { lines, logger: createLogger((line) => lines.push(line)) };
}

/** A minimal SMTP server on localhost: accepts one message and keeps its text. */
function startFakeSmtp(): Promise<{
  server: Server;
  port: number;
  messages: string[];
  commands: string[];
}> {
  const messages: string[] = [];
  const commands: string[] = [];
  const server = createServer((socket) => {
    let inData = false;
    let data = '';
    socket.write('220 fake.test ESMTP\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (inData) {
        data += text;
        if (data.endsWith('\r\n.\r\n')) {
          inData = false;
          messages.push(data);
          data = '';
          socket.write('250 queued\r\n');
        }
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        commands.push(line.slice(0, 4).toUpperCase());
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250 fake.test\r\n');
        else if (cmd === 'MAIL' || cmd === 'RCPT') socket.write('250 ok\r\n');
        else if (cmd === 'DATA') {
          inData = true;
          socket.write('354 go ahead\r\n');
        } else if (cmd === 'QUIT') {
          socket.write('221 bye\r\n');
          socket.end();
        } else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => undefined);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: typeof address === 'object' && address ? address.port : 0,
        messages,
        commands,
      });
    });
  });
}

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(undefined)))));
});

describe('Mailer transport settings (ADM-001 AC1, #698)', () => {
  it('ADM-001 AC1: port 465 uses an encrypted connection from the first byte, other ports do not', () => {
    const base = {
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: undefined,
      SMTP_PASS: undefined,
      SMTP_FROM: undefined,
    };
    expect(buildTransportOptions({ ...base, SMTP_PORT: 465 })?.secure).toBe(true);
    expect(buildTransportOptions({ ...base, SMTP_PORT: 587 })?.secure).toBe(false);
    expect(buildTransportOptions({ ...base, SMTP_PORT: 25 })?.secure).toBe(false);
  });

  it('ADM-001 AC1: every port but 465 must upgrade with STARTTLS; only the tests option allows plain text', () => {
    const base = {
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: undefined,
      SMTP_PASS: undefined,
      SMTP_FROM: undefined,
    };
    expect(buildTransportOptions({ ...base, SMTP_PORT: 587 })?.requireTLS).toBe(true);
    expect(buildTransportOptions({ ...base, SMTP_PORT: 25 })?.requireTLS).toBe(true);
    expect(buildTransportOptions({ ...base, SMTP_PORT: 465 })?.requireTLS).toBe(false);
    expect(
      buildTransportOptions({ ...base, SMTP_PORT: 587 }, { allowPlainText: true })?.requireTLS,
    ).toBe(false);
  });

  it('ADM-001 AC1: email is off unless both host and port are set', () => {
    const none = { SMTP_USER: undefined, SMTP_PASS: undefined, SMTP_FROM: undefined };
    expect(
      buildTransportOptions({ ...none, SMTP_HOST: undefined, SMTP_PORT: undefined }),
    ).toBeNull();
    expect(
      buildTransportOptions({ ...none, SMTP_HOST: 'smtp.example.test', SMTP_PORT: undefined }),
    ).toBeNull();
    expect(buildTransportOptions({ ...none, SMTP_HOST: undefined, SMTP_PORT: 587 })).toBeNull();
  });

  it('ADM-001 AC1: login is passed only when both user and password are set', () => {
    const env = { SMTP_HOST: 'smtp.example.test', SMTP_PORT: 587, SMTP_FROM: undefined };
    expect(
      buildTransportOptions({ ...env, SMTP_USER: 'u', SMTP_PASS: undefined })?.auth,
    ).toBeUndefined();
    expect(buildTransportOptions({ ...env, SMTP_USER: 'u', SMTP_PASS: 'p' })?.auth).toEqual({
      user: 'u',
      pass: 'p',
    });
  });
});

describe('Mailer status and failures (ADM-001 AC1, #698)', () => {
  const off = {
    SMTP_HOST: undefined,
    SMTP_PORT: undefined,
    SMTP_USER: undefined,
    SMTP_PASS: undefined,
    SMTP_FROM: undefined,
  };

  it('ADM-001 AC1: says once that email is off, with no values', () => {
    const { lines, logger } = collectingLogger();
    const mail = createMailService({ getEnv: () => off, logger });
    mail.announceStatus();
    mail.announceStatus();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).level).toBe('warn');
    expect(lines[0]).toContain('Email is off');
  });

  it('ADM-001 AC1: says once that email is configured (not that it works), and prints no host, user or password', () => {
    const { lines, logger } = collectingLogger();
    const env = {
      ...off,
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: 587,
      SMTP_USER: 'mailer-user',
      SMTP_PASS: 'mailer-secret',
    };
    // SMTP_FROM is missing here, so a second line warns about it by name.
    const mail = createMailService({ getEnv: () => env, logger });
    mail.announceStatus();
    mail.announceStatus();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Email is configured');
    expect(lines.join('\n')).not.toMatch(/Email is on|works|ready/i);
    for (const secret of ['smtp.example.test', 'mailer-user', 'mailer-secret']) {
      expect(lines[0]).not.toContain(secret);
    }
  });

  it('ADM-001 AC1: warns by name when the user is set without the password, or the other way round', () => {
    for (const [pair, missing] of [
      [{ SMTP_USER: 'mailer-user' }, 'SMTP_PASS'],
      [{ SMTP_PASS: 'mailer-secret' }, 'SMTP_USER'],
    ] as const) {
      const { lines, logger } = collectingLogger();
      const env = {
        ...off,
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: 587,
        SMTP_FROM: 'noreply@example.test',
        ...pair,
      };
      createMailService({ getEnv: () => env, logger }).announceStatus();
      const warning = lines.find((l) => l.includes(missing));
      expect(warning).toBeDefined();
      expect(JSON.parse(warning as string).level).toBe('warn');
      expect(lines.join('\n')).not.toMatch(/mailer-user|mailer-secret/);
    }
  });

  it('ADM-001 AC1: warns by name when SMTP_FROM is missing', () => {
    const { lines, logger } = collectingLogger();
    const env = { ...off, SMTP_HOST: 'smtp.example.test', SMTP_PORT: 587 };
    createMailService({ getEnv: () => env, logger }).announceStatus();
    expect(lines.some((l) => l.includes('SMTP_FROM') && JSON.parse(l).level === 'warn')).toBe(true);
  });

  it('ADM-001 AC1: a server without STARTTLS gets no password and no message (EMAIL_SEND_FAILED)', async () => {
    const smtp = await startFakeSmtp();
    servers.push(smtp.server);
    const { lines, logger } = collectingLogger();
    const env = {
      ...off,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: smtp.port,
      SMTP_USER: 'mailer-user',
      SMTP_PASS: 'mailer-secret',
      SMTP_FROM: 'noreply@example.test',
    };
    const mail = createMailService({ getEnv: () => env, logger });
    await expect(
      mail.sendEmail({
        to: 'jana.kovacova@example.test',
        subject: 's',
        text: 'https://app.example.test/reset?token=abc',
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_SEND_FAILED' });
    expect(smtp.commands).not.toContain('AUTH');
    expect(smtp.commands).not.toContain('MAIL');
    expect(smtp.commands).not.toContain('DATA');
    expect(smtp.messages).toHaveLength(0);
    expect(lines.join('\n')).not.toContain('Email sent');
  });

  it('ADM-001 AC1: sendEmail fails with EMAIL_OFF and never reports "sent" when email is off', async () => {
    const { lines, logger } = collectingLogger();
    const mail = createMailService({ getEnv: () => off, logger });
    await expect(
      mail.sendEmail({ to: 'jana.kovacova@example.test', subject: 's', text: 't' }),
    ).rejects.toMatchObject({ name: 'EmailDeliveryError', code: 'EMAIL_OFF' });
    const log = lines.join('\n');
    expect(log).not.toContain('Email sent');
    expect(log).not.toContain('jana.kovacova');
  });

  it('ADM-001 AC1: sends through an SMTP server and logs "sent" without the address', async () => {
    const smtp = await startFakeSmtp();
    servers.push(smtp.server);
    const { lines, logger } = collectingLogger();
    const env = {
      ...off,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: smtp.port,
      SMTP_FROM: 'noreply@example.test',
    };
    const mail = createMailService({ getEnv: () => env, logger, allowPlainText: true });
    await mail.sendEmail({
      to: 'peter.horvath@example.test',
      subject: 'Predmet',
      text: 'Telo správy',
    });
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.messages[0]).toContain('Subject: Predmet');
    expect(lines.join('\n')).toContain('Email sent');
    expect(lines.join('\n')).not.toContain('peter.horvath');
  });

  it('ADM-001 AC1: a refused connection fails with EMAIL_SEND_FAILED and the log has no address', async () => {
    const smtp = await startFakeSmtp();
    const closedPort = smtp.port;
    await new Promise((r) => smtp.server.close(() => r(undefined)));
    const { lines, logger } = collectingLogger();
    const env = { ...off, SMTP_HOST: '127.0.0.1', SMTP_PORT: closedPort };
    const mail = createMailService({ getEnv: () => env, logger });
    const error = await mail
      .sendEmail({ to: 'eva.balazova@example.test', subject: 's', text: 't' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect((error as EmailDeliveryError).code).toBe('EMAIL_SEND_FAILED');
    expect((error as Error).message).not.toContain('eva.balazova');
    const log = lines.join('\n');
    expect(log).not.toContain('Email sent');
    expect(log).not.toContain('eva.balazova');
    expect(log).toContain('EMAIL_SEND_FAILED');
  });
});

describe('Account emails when email is off (ADM-001 AC1, #698)', () => {
  // A developer's shell may hold real SMTP settings: clear them so no test can send a real email.
  beforeEach(() => {
    for (const name of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) {
      vi.stubEnv(name, undefined);
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('ADM-001 AC1: the empty values Compose passes for unset settings mean email is off, and the server still starts', async () => {
    // compose/*.yml passes `SMTP_X: ${SMTP_X:-}`, so an unset setting arrives as empty text.
    const composeEmpty = {
      SMTP_HOST: '',
      SMTP_PORT: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      SMTP_FROM: '',
    };
    for (const [name, value] of Object.entries(composeEmpty)) {
      vi.stubEnv(name, value);
    }
    expect(() => loadEnv()).not.toThrow();
    const { lines, logger } = collectingLogger();
    const mail = createMailService({ logger });
    mail.announceStatus();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Email is off');
    await expect(
      mail.sendEmail({ to: 'test@example.test', subject: 's', text: 't' }),
    ).rejects.toMatchObject({ code: 'EMAIL_OFF' });
  });

  it('ADM-001 AC1: the Slovak templates report that nothing was sent', async () => {
    await expect(
      sendVerificationEmailSlovak('test@example.test', 'https://app.example.test/verify?token=123'),
    ).resolves.toBe(false);
    await expect(
      sendPasswordResetSlovak('test@example.test', 'https://app.example.test/reset?token=123'),
    ).resolves.toBe(false);
  });

  it('ADM-001 AC1: a password reset answers the same for a known and an unknown address, and the failure is not shown', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const now = new Date();
      await db.insert(user).values({
        id: 'u-reset-check',
        name: 'Admin Test',
        email: 'admin.reset@example.test',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      const auth = createAuth(db);
      const known = await auth.api.requestPasswordReset({
        body: { email: 'admin.reset@example.test' },
      });
      const unknown = await auth.api.requestPasswordReset({
        body: { email: 'nikto.taky@example.test' },
      });
      expect(known).toEqual(unknown);
      expect(JSON.stringify(known)).not.toMatch(/fail|error|off/i);
    } finally {
      await cleanup();
    }
  });
});

describe('PLT-012 item 4: the account e-mails carry the Choppa brand (#1290)', () => {
  it('PLT-012 AC4: the verification and password reset subjects and sign-off name Choppa, never the old brand', () => {
    const url = 'https://app.example.test/reset?token=synthetic';
    for (const mail of [verificationEmail(url), passwordResetEmail(url)]) {
      expect(mail.subject).toMatch(/ — Choppa$/);
      expect(mail.text).toContain('Tím Choppa');
      expect(mail.html).toContain('Tím Choppa');
      expect(`${mail.subject} ${mail.text} ${mail.html}`).not.toMatch(/Rally|Turnaje/);
      expect(mail.text).toContain(url);
    }
    expect(verificationEmail(url).subject).toBe('Overenie emailovej adresy — Choppa');
    expect(passwordResetEmail(url).subject).toBe('Obnovenie hesla — Choppa');
  });
});
