import express from 'express';
import { db, hashToken, nowIso, uid } from '../db.ts';

export const publicIntegrationRouter = express.Router();

const keyRateBuckets = new Map<string, { count: number; resetAt: number }>();

publicIntegrationRouter.post('/v1/integrations/admissions', (req, res) => {
  const apiKey = String(req.header('x-academy-api-key') || '').trim();
  if (!apiKey) {
    res.status(401).json({ error: 'Missing x-academy-api-key header.' });
    return;
  }

  const cred = db
    .prepare(
      `SELECT c.*, t.status as tenant_status
       FROM integration_credentials c
       JOIN tenants t ON t.id = c.tenant_id
       WHERE c.api_key_hash = ? AND c.is_active = 1`
    )
    .get(hashToken(apiKey)) as Record<string, any> | undefined;

  if (!cred || cred.tenant_status !== 'active') {
    res.status(403).json({ error: 'Invalid or inactive integration credential.' });
    return;
  }

  // Per-key rate limit check
  const now = Date.now();
  const bucket = keyRateBuckets.get(cred.id);
  if (!bucket || bucket.resetAt < now) {
    keyRateBuckets.set(cred.id, { count: 1, resetAt: now + 60_000 });
  } else if (bucket.count >= cred.rate_limit_per_min) {
    db.prepare(
      `INSERT INTO integration_events (id, tenant_id, credential_id, source, status, payload_summary, error_message, created_at)
       VALUES (?, ?, ?, ?, 'rate_limited', ?, 'Rate limit exceeded', ?)`
    ).run(uid(), cred.tenant_id, cred.id, cred.source_name, 'Admissions webhook', nowIso());
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  } else {
    bucket.count += 1;
  }

  // Basic honeypot spam prevention
  if (req.body?.website_hp || req.body?._honeypot) {
    db.prepare(
      `INSERT INTO integration_events (id, tenant_id, credential_id, source, status, payload_summary, error_message, created_at)
       VALUES (?, ?, ?, ?, 'rejected', ?, 'Spam honeypot triggered', ?)`
    ).run(uid(), cred.tenant_id, cred.id, cred.source_name, 'Blocked spam submission', nowIso());
    res.status(400).json({ error: 'Invalid submission.' });
    return;
  }

  const applicantName = String(req.body?.applicantName || req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  if (!applicantName || !phone) {
    res.status(400).json({ error: 'applicantName and phone are required.' });
    return;
  }

  const count = (
    db.prepare('SELECT COUNT(*) as cnt FROM admissions WHERE tenant_id = ?').get(cred.tenant_id) as { cnt: number }
  ).cnt;
  const code = `ADM-${101 + count}`;
  const admId = uid();
  const ts = nowIso();
  const source = String(req.body?.source || cred.source_name || 'website').trim();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO admissions (
         id, tenant_id, application_code, applicant_name, phone, email, course_interest_text,
         preferred_timing, message, source, application_date, status, status_history_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`
    ).run(
      admId,
      cred.tenant_id,
      code,
      applicantName,
      phone,
      String(req.body?.email || '').trim(),
      String(req.body?.course || '').trim(),
      String(req.body?.preferredSchedule || '').trim(),
      String(req.body?.message || '').trim(),
      source,
      ts.slice(0, 10),
      JSON.stringify([{ status: 'new', at: ts, by: `Website API (${source})` }]),
      ts,
      ts
    );

    db.prepare(
      `INSERT INTO notifications (id, tenant_id, target_role, type, title, message, link_path, is_read, created_at)
       VALUES (?, ?, 'tenant_admin', 'admission', 'New Website Admission Inquiry', ?, '/admissions', 0, ?)`
    ).run(uid(), cred.tenant_id, `${applicantName} submitted an application via ${source}.`, ts);

    db.prepare(
      `INSERT INTO integration_events (id, tenant_id, credential_id, source, status, payload_summary, error_message, created_at)
       VALUES (?, ?, ?, ?, 'success', ?, '', ?)`
    ).run(uid(), cred.tenant_id, cred.id, source, `${code}: ${applicantName}`, ts);
  })();

  res.status(201).json({ ok: true, applicationId: admId, applicationCode: code });
});
