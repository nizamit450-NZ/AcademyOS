import nodemailer from 'nodemailer';
import { db, nowIso, uid } from './db.ts';

export interface EmailDispatchResult {
  id: string;
  status: 'sent_smtp' | 'sent_gmail' | 'queued_local';
  providerNote: string;
}

export interface GmailSendOutcome {
  ok: boolean;
  status: 'sent_gmail' | 'queued_local';
  providerNote: string;
  code?: 'GMAIL_AUTH_EXPIRED' | 'GMAIL_SCOPE_REQUIRED' | 'GMAIL_API_ERROR';
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  configured: boolean;
}

export function resolveSmtpConfig(): ResolvedSmtpConfig {
  let row:
    | {
        smtp_host?: string;
        smtp_port?: number;
        smtp_user?: string;
        smtp_pass?: string;
        smtp_from?: string;
      }
    | undefined;
  try {
    row = db
      .prepare('SELECT smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from FROM platform_settings LIMIT 1')
      .get() as typeof row;
  } catch {
    row = undefined;
  }

  const host = (row?.smtp_host || process.env.SMTP_HOST || '').trim();
  const portRaw = Number(row?.smtp_host ? row?.smtp_port : process.env.SMTP_PORT || 465);
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? Math.round(portRaw) : 465;
  const user = (row?.smtp_user || process.env.SMTP_USER || '').trim();
  const pass = (row?.smtp_pass || process.env.SMTP_PASS || '').trim();
  const from = (row?.smtp_from || process.env.SMTP_FROM || user || 'no-reply@theonesolutions.io').trim();

  return {
    host,
    port,
    user,
    pass,
    from,
    configured: Boolean(host && user && pass),
  };
}

export function isSmtpConfigured(): boolean {
  return resolveSmtpConfig().configured;
}

function buildTransporter(cfg: ResolvedSmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
  });
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function encodeRfc2047Subject(subject: string): string {
  return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

export async function sendEmailViaGmailApi(params: {
  gmailAccessToken: string;
  toEmail: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  senderEmail?: string;
}): Promise<GmailSendOutcome> {
  const boundary = `aos_boundary_${uid().replace(/-/g, '')}`;
  const headers: string[] = [];
  if (params.senderEmail) {
    headers.push(`From: "The Digital Studio" <${params.senderEmail}>`);
  }
  headers.push(`To: ${params.toEmail}`);
  headers.push(`Subject: ${encodeRfc2047Subject(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);

  const mimeMessage = [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.textBody, 'utf8').toString('base64'),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.htmlBody, 'utf8').toString('base64'),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.gmailAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: encodeBase64Url(mimeMessage) }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      let reason = errBody;
      try {
        const parsed = JSON.parse(errBody) as { error?: { message?: string; status?: string } };
        reason = parsed?.error?.message || errBody;
      } catch {
        // keep raw text
      }

      if (res.status === 401) {
        return {
          ok: false,
          status: 'queued_local',
          code: 'GMAIL_AUTH_EXPIRED',
          error: 'Google authorization expired. Please click Confirm & Send via Gmail to authorize again.',
          providerNote: `Gmail authorization expired (${reason})`,
        };
      }
      if (
        res.status === 403 &&
        (reason.toLowerCase().includes('insufficient') || reason.toLowerCase().includes('scope'))
      ) {
        return {
          ok: false,
          status: 'queued_local',
          code: 'GMAIL_SCOPE_REQUIRED',
          error: 'Gmail send permission was not granted yet. Click Authorize Gmail & Send to grant permission.',
          providerNote: `Gmail send scope not granted (${reason})`,
        };
      }
      return {
        ok: false,
        status: 'queued_local',
        code: 'GMAIL_API_ERROR',
        error: `Gmail delivery failed: ${reason}`,
        providerNote: `Gmail API error (${res.status}): ${reason}`,
      };
    }

    const data = (await res.json()) as { id?: string };
    return {
      ok: true,
      status: 'sent_gmail',
      providerNote: `Delivered via Gmail API${data.id ? ` (Message ID: ${data.id})` : ''}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error calling Gmail API';
    return {
      ok: false,
      status: 'queued_local',
      code: 'GMAIL_API_ERROR',
      error: msg,
      providerNote: `Gmail API request failed: ${msg}`,
    };
  }
}

export async function dispatchOutboxViaGmail(params: {
  outboxId: string;
  gmailAccessToken: string;
  senderEmail?: string;
}): Promise<GmailSendOutcome & { toEmail?: string; tenantId?: string | null }> {
  const row = db.prepare('SELECT * FROM email_outbox WHERE id = ?').get(params.outboxId) as
    | {
        id: string;
        tenant_id: string | null;
        to_email: string;
        subject: string;
        html_body: string;
        text_body: string;
      }
    | undefined;

  if (!row) {
    return {
      ok: false,
      status: 'queued_local',
      code: 'GMAIL_API_ERROR',
      error: 'Email outbox record not found.',
      providerNote: 'Email outbox record not found.',
    };
  }

  const outcome = await sendEmailViaGmailApi({
    gmailAccessToken: params.gmailAccessToken,
    toEmail: row.to_email,
    subject: row.subject,
    htmlBody: row.html_body,
    textBody: row.text_body,
    senderEmail: params.senderEmail,
  });

  if (outcome.ok) {
    db.prepare(`UPDATE email_outbox SET status = 'sent_gmail', provider_note = ? WHERE id = ?`).run(
      outcome.providerNote,
      row.id
    );
  } else {
    db.prepare(`UPDATE email_outbox SET provider_note = ? WHERE id = ?`).run(outcome.providerNote, row.id);
  }

  return {
    ...outcome,
    toEmail: row.to_email,
    tenantId: row.tenant_id,
  };
}

export async function dispatchOutboxViaSmtp(outboxId: string): Promise<{
  ok: boolean;
  status: 'sent_smtp' | 'queued_local';
  providerNote: string;
  toEmail?: string;
  tenantId?: string | null;
}> {
  const row = db.prepare('SELECT * FROM email_outbox WHERE id = ?').get(outboxId) as
    | {
        id: string;
        tenant_id: string | null;
        to_email: string;
        subject: string;
        html_body: string;
        text_body: string;
      }
    | undefined;

  if (!row) {
    return {
      ok: false,
      status: 'queued_local',
      providerNote: 'Email outbox record not found.',
    };
  }

  const cfg = resolveSmtpConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 'queued_local',
      providerNote: 'SMTP is not configured. Please enter your SMTP / Gmail App Password in Settings -> Live SMTP Transport.',
      toEmail: row.to_email,
      tenantId: row.tenant_id,
    };
  }

  try {
    const transporter = buildTransporter(cfg);
    await transporter.sendMail({
      from: `"The Digital Studio" <${cfg.from}>`,
      to: row.to_email,
      subject: row.subject,
      text: row.text_body,
      html: row.html_body,
    });

    const providerNote = `Delivered via SMTP (${cfg.host}:${cfg.port})`;
    db.prepare(`UPDATE email_outbox SET status = 'sent_smtp', provider_note = ? WHERE id = ?`).run(
      providerNote,
      row.id
    );

    return {
      ok: true,
      status: 'sent_smtp',
      providerNote,
      toEmail: row.to_email,
      tenantId: row.tenant_id,
    };
  } catch (err) {
    const providerNote = `SMTP delivery failed: ${err instanceof Error ? err.message : 'unknown error'}`;
    db.prepare(`UPDATE email_outbox SET provider_note = ? WHERE id = ?`).run(providerNote, row.id);
    return {
      ok: false,
      status: 'queued_local',
      providerNote,
      toEmail: row.to_email,
      tenantId: row.tenant_id,
    };
  }
}

export async function dispatchEmail(params: {
  tenantId: string | null;
  toEmail: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  gmailAccessToken?: string;
  senderEmail?: string;
}): Promise<EmailDispatchResult> {
  const cfg = resolveSmtpConfig();

  let status: 'sent_smtp' | 'sent_gmail' | 'queued_local' = 'queued_local';
  let providerNote =
    'SMTP is not configured yet. You can send directly via your connected Gmail account or configure SMTP in Platform Settings.';

  if (cfg.configured) {
    try {
      const transporter = buildTransporter(cfg);
      await transporter.sendMail({
        from: `"The Digital Studio" <${cfg.from}>`,
        to: params.toEmail,
        subject: params.subject,
        text: params.textBody,
        html: params.htmlBody,
      });
      status = 'sent_smtp';
      providerNote = `Delivered via SMTP (${cfg.host}:${cfg.port})`;
    } catch (err) {
      status = 'queued_local';
      providerNote = `SMTP delivery failed (${err instanceof Error ? err.message : 'unknown error'}); saved in Outbox.`;
    }
  } else if (params.gmailAccessToken) {
    const gmailOutcome = await sendEmailViaGmailApi({
      gmailAccessToken: params.gmailAccessToken,
      toEmail: params.toEmail,
      subject: params.subject,
      htmlBody: params.htmlBody,
      textBody: params.textBody,
      senderEmail: params.senderEmail,
    });
    status = gmailOutcome.status;
    providerNote = gmailOutcome.providerNote;
  }

  const id = uid();
  db.prepare(
    `INSERT INTO email_outbox (id, tenant_id, to_email, subject, html_body, text_body, status, provider_note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.tenantId,
    params.toEmail,
    params.subject,
    params.htmlBody,
    params.textBody,
    status,
    providerNote,
    nowIso()
  );

  return { id, status, providerNote };
}

export async function verifyAndTestSmtp(toEmail: string): Promise<{
  ok: boolean;
  status: 'sent_smtp' | 'sent_gmail' | 'queued_local';
  providerNote: string;
}> {
  const cfg = resolveSmtpConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      status: 'queued_local',
      providerNote: 'SMTP host, username, and password/app password are all required before sending test emails.',
    };
  }

  try {
    const transporter = buildTransporter(cfg);
    await transporter.verify();
    const res = await dispatchEmail({
      tenantId: null,
      toEmail,
      subject: 'The Digital Studio — Live Email Transport Verified',
      textBody: `Hello,\n\nYour SMTP configuration (${cfg.host}:${cfg.port}) for The Digital Studio is working properly. Academy invitation links will now be delivered to recipients' inboxes.\n\nSent at ${nowIso()}`,
      htmlBody: `<div style="font-family: Arial, sans-serif; max-width: 560px; padding: 20px;"><h2>SMTP Connection Verified</h2><p>Your email transport (<strong>${escapeHtml(cfg.host)}:${cfg.port}</strong>) for <strong>The Digital Studio</strong> is active. Academy invitation emails will now be delivered directly to recipients.</p></div>`,
    });
    return {
      ok: res.status === 'sent_smtp',
      status: res.status,
      providerNote: res.providerNote,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'queued_local',
      providerNote: `SMTP connection failed: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }
}

export async function sendTenantInvitationEmail(params: {
  tenantId: string;
  academyName: string;
  subdomain: string;
  toEmail: string;
  inviteUrl: string;
  expiresAt: string;
}): Promise<EmailDispatchResult> {
  const subject = `Welcome to The Digital Studio — Set up ${params.academyName}`;
  const expiresLabel = new Date(params.expiresAt).toUTCString();
  const fullSubdomain = `${params.subdomain}.theonesolutions.app`;

  const textBody = [
    'Welcome to The Digital Studio',
    '',
    `Your academy workspace has been provisioned for ${params.academyName}.`,
    `Assigned Subdomain: ${fullSubdomain}`,
    `Registered Email: ${params.toEmail}`,
    '',
    'Please open your secure, single-use invitation link below to choose your username and password:',
    params.inviteUrl,
    '',
    `This link expires on ${expiresLabel} and works exclusively for ${params.toEmail}.`,
    'After you submit your credentials, your account will be reviewed and activated by the Super Admin before dashboard access is enabled.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <p style="font-size: 12px; font-weight: 600; color: #1d4ed8; margin: 0 0 8px;">The Digital Studio — ACADEX</p>
      <h1 style="font-size: 22px; margin: 0 0 16px;">Welcome to The Digital Studio</h1>
      <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px;">
        An academy workspace has been created for <strong>${escapeHtml(params.academyName)}</strong>.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin-bottom: 20px; font-size: 14px;">
        <div><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
        <div style="margin-top: 4px;"><strong>Assigned Subdomain:</strong> ${escapeHtml(fullSubdomain)}</div>
        <div style="margin-top: 4px;"><strong>Authorized Email:</strong> ${escapeHtml(params.toEmail)}</div>
      </div>
      <p style="font-size: 14px; line-height: 1.6; margin: 0 0 20px;">
        Click the secure invitation link below to set your username and password. Once submitted, the Super Admin will review and approve your request before your account is activated.
      </p>
      <a href="${escapeHtml(params.inviteUrl)}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 8px;">
        Complete Account Setup
      </a>
      <p style="font-size: 12px; color: #64748b; margin-top: 20px; line-height: 1.5;">
        Security notice: This invitation link is single-use, expires on ${escapeHtml(expiresLabel)}, and only works for ${escapeHtml(params.toEmail)}.
      </p>
    </div>
  `;

  return dispatchEmail({
    tenantId: params.tenantId,
    toEmail: params.toEmail,
    subject,
    htmlBody,
    textBody,
  });
}

export async function sendTenantApprovalEmail(params: {
  tenantId: string;
  academyName: string;
  subdomain: string;
  toEmail: string;
  username: string;
  approved: boolean;
  notes?: string;
  gmailAccessToken?: string;
  senderEmail?: string;
}): Promise<EmailDispatchResult> {
  const fullSubdomain = `${params.subdomain}.theonesolutions.app`;
  const subject = params.approved
    ? `Your ${params.academyName} account on The Digital Studio is approved`
    : `Update on your ${params.academyName} setup request`;

  const textBody = params.approved
    ? [
        `Welcome to The Digital Studio, ${params.academyName}!`,
        '',
        'Your academy administrator account has been approved and activated by the Super Admin.',
        `Username: ${params.username}`,
        `Assigned Subdomain: ${fullSubdomain}`,
        '',
        'You can now sign in to your ACADEX management portal.',
      ].join('\n')
    : [
        `Your account approval request for ${params.academyName} was not approved.`,
        params.notes ? `Reason: ${params.notes}` : '',
        'Please contact support for assistance.',
      ].join('\n');

  const htmlBody = `<div style="font-family: Arial, sans-serif; max-width: 580px; padding: 20px;">
    <h2>${escapeHtml(subject)}</h2>
    <p>${escapeHtml(textBody).replace(/\n/g, '<br/>')}</p>
  </div>`;

  return dispatchEmail({
    tenantId: params.tenantId,
    toEmail: params.toEmail,
    subject,
    htmlBody,
    textBody,
    gmailAccessToken: params.gmailAccessToken,
    senderEmail: params.senderEmail,
  });
}
