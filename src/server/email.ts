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
  const from = (row?.smtp_from || process.env.SMTP_FROM || user || 'no-reply@acadex.edu').trim();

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
    headers.push(`From: "ACADEX.edu" <${params.senderEmail}>`);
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
      from: `"ACADEX.edu" <${cfg.from}>`,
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
        from: `"ACADEX.edu" <${cfg.from}>`,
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

  let safeTenantId: string | null = params.tenantId || null;
  if (safeTenantId) {
    try {
      const exists = db.prepare('SELECT id FROM tenants WHERE id = ?').get(safeTenantId);
      if (!exists) {
        safeTenantId = null;
      }
    } catch {
      safeTenantId = null;
    }
  }

  const id = uid();
  try {
    db.prepare(
      `INSERT INTO email_outbox (id, tenant_id, to_email, subject, html_body, text_body, status, provider_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      safeTenantId,
      params.toEmail,
      params.subject,
      params.htmlBody,
      params.textBody,
      status,
      providerNote,
      nowIso()
    );
  } catch (dbErr) {
    console.warn('[Email] Outbox insert warning:', dbErr);
  }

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
      subject: 'ACADEX.edu — Live Email Transport Verified',
      textBody: `Hello,\n\nYour SMTP configuration (${cfg.host}:${cfg.port}) for ACADEX.edu is working properly. Academy invitation links will now be delivered to recipients' inboxes.\n\nSent at ${nowIso()}`,
      htmlBody: `<div style="font-family: Arial, sans-serif; max-width: 560px; padding: 20px;"><h2>SMTP Connection Verified</h2><p>Your email transport (<strong>${escapeHtml(cfg.host)}:${cfg.port}</strong>) for <strong>ACADEX.edu</strong> is active. Academy invitation emails will now be delivered directly to recipients.</p></div>`,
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
  const subject = `Welcome to ACADEX — Set up ${params.academyName}`;
  const expiresLabel = new Date(params.expiresAt).toUTCString();
  const fullSubdomain = `${params.subdomain}.acadex.app`;

  const textBody = [
    'Welcome to ACADEX — Institution Management System',
    '',
    `An academy workspace has been created for ${params.academyName}.`,
    `Assigned Subdomain: ${fullSubdomain}`,
    `Authorized Email: ${params.toEmail}`,
    '',
    'Please open your secure, single-use invitation link below to set your administrator credentials:',
    params.inviteUrl,
    '',
    `This link expires on ${expiresLabel} and works exclusively for ${params.toEmail}.`,
    'Once submitted, your account will be reviewed and activated by the Super Admin.',
    '',
    'Developed by The Digital Studio — ACADEX Platform',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <div style="display: flex; align-items: center; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #f1f5f9;">
        <div>
          <h2 style="font-size: 20px; color: #13294b; margin: 0; font-weight: 700;">ACADEX</h2>
          <p style="font-size: 12px; color: #64748b; margin: 2px 0 0;">Institution Management System · The Digital Studio</p>
        </div>
      </div>
      <h3 style="font-size: 18px; color: #1e293b; margin: 0 0 14px;">Welcome to ACADEX</h3>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px;">
        An academy workspace has been provisioned for <strong>${escapeHtml(params.academyName)}</strong>.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 22px; font-size: 13px;">
        <div style="color: #475569;"><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Assigned Subdomain:</strong> ${escapeHtml(fullSubdomain)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Authorized Email:</strong> ${escapeHtml(params.toEmail)}</div>
      </div>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 20px;">
        Click the secure button below to set your username and password. After submission, your request will be reviewed by the Super Admin before activation.
      </p>
      <div style="text-align: center; margin: 24px 0;">
        <a href="${escapeHtml(params.inviteUrl)}" style="display: inline-block; background: #13294b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 28px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
          Complete Account Setup
        </a>
      </div>
      <p style="font-size: 12px; color: #94a3b8; margin-top: 24px; line-height: 1.5; border-top: 1px solid #f1f5f9; padding-top: 16px;">
        Security notice: Single-use link. Expires on ${escapeHtml(expiresLabel)}. Locked to ${escapeHtml(params.toEmail)}.<br/>
        Direct link: <a href="${escapeHtml(params.inviteUrl)}" style="color: #2563eb; word-break: break-all;">${escapeHtml(params.inviteUrl)}</a>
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

export async function sendTenantRegistrationConfirmationEmail(params: {
  tenantId: string;
  academyName: string;
  subdomain: string;
  toEmail: string;
  fullName: string;
  username: string;
}): Promise<EmailDispatchResult> {
  const subject = `Registration Received — ACADEX Institution Management System (${params.academyName})`;
  const fullSubdomain = `${params.subdomain}.acadex.app`;

  const textBody = [
    `Hello ${params.fullName},`,
    '',
    `Thank you for registering your administrator credentials for ${params.academyName} on ACADEX — Institution Management System.`,
    '',
    `Account Summary:`,
    `• Academy: ${params.academyName}`,
    `• Username: @${params.username}`,
    `• Email: ${params.toEmail}`,
    `• Subdomain: ${fullSubdomain}`,
    `• Status: Awaiting Super Admin Approval`,
    '',
    `Your account registration has been submitted successfully to the platform administrator.`,
    `As soon as your account is reviewed and approved, you will receive an activation confirmation email with your direct sign-in link.`,
    '',
    `Developed by The Digital Studio — ACADEX`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <div style="margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #f1f5f9;">
        <h2 style="font-size: 20px; color: #13294b; margin: 0; font-weight: 700;">ACADEX</h2>
        <p style="font-size: 12px; color: #64748b; margin: 2px 0 0;">Institution Management System · The Digital Studio</p>
      </div>
      <h3 style="font-size: 18px; color: #1e293b; margin: 0 0 14px;">Registration Received</h3>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px;">
        Hello <strong>${escapeHtml(params.fullName)}</strong>, your administrator credentials for <strong>${escapeHtml(params.academyName)}</strong> have been received successfully.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px;">
        <div style="color: #475569;"><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Username:</strong> @${escapeHtml(params.username)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Email:</strong> ${escapeHtml(params.toEmail)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Subdomain:</strong> ${escapeHtml(fullSubdomain)}</div>
        <div style="margin-top: 6px; color: #b45309; font-weight: 600;">Status: Pending Super Admin Approval</div>
      </div>
      <p style="font-size: 14px; line-height: 1.6; color: #475569;">
        Your account is currently in the review queue. You will receive an activation email as soon as the Super Admin verifies and activates your academy workspace.
      </p>
      <p style="font-size: 12px; color: #94a3b8; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 14px;">
        Developed by The Digital Studio · ACADEX Platform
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

export async function sendAdminNewRegistrationAlertEmail(params: {
  superAdminEmail: string;
  academyName: string;
  subdomain: string;
  applicantName: string;
  applicantEmail: string;
  username: string;
  reviewUrl: string;
}): Promise<EmailDispatchResult> {
  const subject = `Action Required: New Academy Registration Pending Approval — ${params.academyName}`;
  const textBody = [
    `New Academy Registration on ACADEX`,
    '',
    `An academy administrator has submitted their account credentials and is awaiting your review:`,
    `• Academy: ${params.academyName}`,
    `• Administrator: ${params.applicantName} (@${params.username})`,
    `• Email: ${params.applicantEmail}`,
    `• Subdomain: ${params.subdomain}`,
    '',
    `Review and approve this academy in your Super Admin Portal:`,
    params.reviewUrl,
    '',
    `Developed by The Digital Studio — ACADEX`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #13294b; margin: 0 0 8px; font-size: 18px;">New Academy Registration Pending Approval</h2>
      <p style="color: #64748b; font-size: 12px; margin: 0 0 16px;">ACADEX — Developed by The Digital Studio</p>
      <p style="font-size: 14px; line-height: 1.6; color: #334155;">
        <strong>${escapeHtml(params.applicantName)}</strong> has completed registration for <strong>${escapeHtml(params.academyName)}</strong>.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 16px 0; font-size: 13px;">
        <div><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
        <div style="margin-top: 4px;"><strong>Admin:</strong> ${escapeHtml(params.applicantName)} (@${escapeHtml(params.username)})</div>
        <div style="margin-top: 4px;"><strong>Email:</strong> ${escapeHtml(params.applicantEmail)}</div>
      </div>
      <a href="${escapeHtml(params.reviewUrl)}" style="display: inline-block; background: #13294b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 22px; border-radius: 6px;">
        Review in Admin Portal
      </a>
    </div>
  `;

  return dispatchEmail({
    tenantId: null,
    toEmail: params.superAdminEmail,
    subject,
    htmlBody,
    textBody,
  });
}

export async function sendTenantRegistrationConfirmationEmail(params: {
  tenantId: string;
  academyName: string;
  subdomain: string;
  toEmail: string;
  fullName: string;
  username: string;
}): Promise<EmailDispatchResult> {
  const fullSubdomain = `${params.subdomain}.acadex.app`;
  const subject = `Welcome to ACADEX – Your Academy "${params.academyName}" is Ready`;

  const textBody = [
    `Hello ${params.fullName},`,
    '',
    `Your account for the academy "${params.academyName}" has been successfully set up.`,
    `You can now access your ACADEX workspace at:`,
    `${fullSubdomain}`,
    '',
    `Login using your username: @${params.username}`,
    `Visit https://${fullSubdomain}/login to sign in.`,
    '',
    'If you have any questions, please contact support.',
    '',
    'Developed by The Digital Studio – ACADEX Platform',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <div style="margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #f1f5f9;">
        <h2 style="font-size: 20px; color: #13294b; margin: 0; font-weight: 700;">ACADEX</h2>
        <p style="font-size: 12px; color: #64748b; margin: 2px 0 0;">Institution Management System · The Digital Studio</p>
      </div>
      <h3 style="font-size: 18px; color: #0f766e; margin: 0 0 14px;">Welcome aboard!</h3>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px;">
        Hello ${escapeHtml(params.fullName)},<br/><br/>
        Your academy "${escapeHtml(params.academyName)}" is now active on ACADEX.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 22px; font-size: 13px;">
        <div style="color: #475569;"><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Username:</strong> @${escapeHtml(params.username)}</div>
        <div style="margin-top: 6px; color: #475569;"><strong>Subdomain:</strong> ${escapeHtml(fullSubdomain)}</div>
      </div>
      <div style="text-align: center; margin: 24px 0;">
        <a href="https://${escapeHtml(fullSubdomain)}/login" style="display: inline-block; background: #13294b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 28px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
          Sign in to ACADEX Portal
        </a>
      </div>
      <p style="font-size: 12px; color: #94a3b8; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 14px;">
        Developed by The Digital Studio · ACADEX Platform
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
  loginUrl?: string;
  gmailAccessToken?: string;
  senderEmail?: string;
}): Promise<EmailDispatchResult> {
  const fullSubdomain = `${params.subdomain}.acadex.app`;
  const subject = params.approved
    ? `Account Approved — Welcome to ACADEX (${params.academyName})`
    : `Update on your ${params.academyName} setup request`;

  const loginTarget = params.loginUrl || 'http://localhost:3000/login';

  const textBody = params.approved
    ? [
        `Congratulations, your academy account for ${params.academyName} has been approved!`,
        '',
        'Your ACADEX workspace is now active and ready for use.',
        `• Academy: ${params.academyName}`,
        `• Username: @${params.username}`,
        `• Subdomain: ${fullSubdomain}`,
        `• Sign-in URL: ${loginTarget}`,
        '',
        'You can now sign in with your username and password.',
        '',
        'Developed by The Digital Studio — ACADEX Platform',
      ].join('\n')
    : [
        `Your account approval request for ${params.academyName} was not approved.`,
        params.notes ? `Reason: ${params.notes}` : '',
        'Please contact platform support for assistance.',
        '',
        'The Digital Studio Team — ACADEX',
      ].join('\n');

  const htmlBody = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; color: #0f172a; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
      <div style="margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #f1f5f9;">
        <h2 style="font-size: 20px; color: #13294b; margin: 0; font-weight: 700;">ACADEX</h2>
        <p style="font-size: 12px; color: #64748b; margin: 2px 0 0;">Institution Management System · The Digital Studio</p>
      </div>
      <h3 style="font-size: 18px; color: ${params.approved ? '#0f766e' : '#b91c1c'}; margin: 0 0 14px;">
        ${params.approved ? 'Account Approved & Active' : 'Setup Request Update'}
      </h3>
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px;">
        ${
          params.approved
            ? `Congratulations! Your administrator account for <strong>${escapeHtml(params.academyName)}</strong> has been approved by the Super Admin.`
            : `Your registration for <strong>${escapeHtml(params.academyName)}</strong> was not approved.`
        }
      </p>
      ${
        params.approved
          ? `
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 22px; font-size: 13px;">
          <div style="color: #475569;"><strong>Academy:</strong> ${escapeHtml(params.academyName)}</div>
          <div style="margin-top: 6px; color: #475569;"><strong>Username:</strong> @${escapeHtml(params.username)}</div>
          <div style="margin-top: 6px; color: #475569;"><strong>Subdomain:</strong> ${escapeHtml(fullSubdomain)}</div>
        </div>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${escapeHtml(loginTarget)}" style="display: inline-block; background: #13294b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 28px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
            Sign in to ACADEX Portal
          </a>
        </div>
      `
          : params.notes
          ? `<p style="font-size: 13px; color: #64748b;"><strong>Notes:</strong> ${escapeHtml(params.notes)}</p>`
          : ''
      }
      <p style="font-size: 12px; color: #94a3b8; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 14px;">
        Developed by The Digital Studio · ACADEX Platform
      </p>
    </div>
  `;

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
