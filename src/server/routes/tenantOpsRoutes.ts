import express from 'express';
import { DEFAULT_PERMISSIONS_BY_ROLE, logAudit, requirePermission, requireTenantAuth } from '../auth.ts';
import { db, generateSecureToken, hashPassword, hashToken, nowIso, uid } from '../db.ts';
import { getTenantBundle } from '../serializers.ts';
import type { TenantPermissions, TenantRole } from '../../types/domain.ts';

export const tenantOpsRouter = express.Router();
tenantOpsRouter.use(requireTenantAuth);

function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

function recomputeFeeStatus(feeAssignmentId: string, tenantId: string): void {
  const fee = db
    .prepare('SELECT id, amount, discount, late_fee, due_date, status FROM fee_assignments WHERE id = ? AND tenant_id = ?')
    .get(feeAssignmentId, tenantId) as
    | { id: string; amount: number; discount: number; late_fee: number; due_date: string; status: string }
    | undefined;
  if (!fee || fee.status === 'void') return;

  const paid = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE fee_assignment_id = ? AND tenant_id = ? AND status = 'completed'`
      )
      .get(feeAssignmentId, tenantId) as { total: number }
  ).total;

  const netDue = Math.max(0, roundMoney(fee.amount - fee.discount + fee.late_fee));
  const today = nowIso().slice(0, 10);
  let nextStatus: string = 'unpaid';
  if (paid >= netDue && netDue > 0) {
    nextStatus = 'paid';
  } else if (paid > 0) {
    nextStatus = 'partial';
  } else if (fee.due_date < today) {
    nextStatus = 'overdue';
  }

  db.prepare('UPDATE fee_assignments SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
    nextStatus,
    nowIso(),
    feeAssignmentId,
    tenantId
  );
}

// =========================================================================
// ATTENDANCE MANAGEMENT (DUPLICATE-SAFE & AUDITED)
// =========================================================================

tenantOpsRouter.get('/attendance', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const batchId = String(req.query.batchId || '').trim();
  const date = String(req.query.date || nowIso().slice(0, 10)).trim();

  if (!batchId) {
    // Return recent attendance sessions summary
    const sessions = db
      .prepare(
        `SELECT ats.*, b.name as batch_name,
                SUM(CASE WHEN ar.status = 'present' THEN 1 ELSE 0 END) as present_count,
                SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) as absent_count,
                SUM(CASE WHEN ar.status = 'late' THEN 1 ELSE 0 END) as late_count,
                SUM(CASE WHEN ar.status = 'excused' THEN 1 ELSE 0 END) as excused_count,
                COUNT(ar.id) as total_marked
         FROM attendance_sessions ats
         JOIN batches b ON b.id = ats.batch_id
         LEFT JOIN attendance_records ar ON ar.session_id = ats.id
         WHERE ats.tenant_id = ?
         GROUP BY ats.id
         ORDER BY ats.session_date DESC LIMIT 25`
      )
      .all(tenantId);
    res.json({ sessions });
    return;
  }

  const batch = db.prepare('SELECT id, name FROM batches WHERE id = ? AND tenant_id = ?').get(batchId, tenantId) as
    | { id: string; name: string }
    | undefined;
  if (!batch) {
    res.status(404).json({ error: 'Batch not found.' });
    return;
  }

  const existingSession = db
    .prepare('SELECT * FROM attendance_sessions WHERE tenant_id = ? AND batch_id = ? AND session_date = ?')
    .get(tenantId, batchId, date) as Record<string, any> | undefined;

  const roster = db
    .prepare(
      `SELECT s.id as student_id, s.student_code, s.full_name
       FROM batch_students bs
       JOIN students s ON s.id = bs.student_id
       WHERE bs.batch_id = ? AND bs.tenant_id = ? AND bs.status = 'active' AND s.status = 'active'
       ORDER BY s.full_name ASC`
    )
    .all(batchId, tenantId) as Array<{ student_id: string; student_code: string; full_name: string }>;

  const existingRecordsMap = new Map<string, { status: string; remarks: string }>();
  if (existingSession) {
    const recs = db
      .prepare('SELECT student_id, status, remarks FROM attendance_records WHERE session_id = ? AND tenant_id = ?')
      .all(existingSession.id, tenantId) as Array<{ student_id: string; status: string; remarks: string }>;
    for (const r of recs) existingRecordsMap.set(r.student_id, { status: r.status, remarks: r.remarks });
  }

  res.json({
    sessionId: existingSession?.id || null,
    alreadyExists: Boolean(existingSession),
    notes: existingSession?.notes || '',
    batchName: batch.name,
    date,
    students: roster.map((s) => ({
      studentId: s.student_id,
      studentCode: s.student_code,
      fullName: s.full_name,
      status: existingRecordsMap.get(s.student_id)?.status || 'present',
      remarks: existingRecordsMap.get(s.student_id)?.remarks || '',
    })),
  });
});

tenantOpsRouter.post('/attendance', requirePermission('manageAttendance'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const batchId = String(req.body?.batchId || '').trim();
  const date = String(req.body?.date || '').trim();
  const notes = String(req.body?.notes || '').trim();
  const records: Array<{ studentId: string; status: string; remarks?: string }> = Array.isArray(req.body?.records)
    ? req.body.records
    : [];

  if (!batchId || !date || records.length === 0) {
    res.status(400).json({ error: 'Batch, date, and at least one student attendance entry are required.' });
    return;
  }

  const batch = db.prepare('SELECT id FROM batches WHERE id = ? AND tenant_id = ?').get(batchId, tenantId);
  if (!batch) {
    res.status(404).json({ error: 'Batch not found.' });
    return;
  }

  const ts = nowIso();
  const validStatuses = ['present', 'absent', 'late', 'excused'];

  const outcome = db.transaction(() => {
    let session = db
      .prepare('SELECT * FROM attendance_sessions WHERE tenant_id = ? AND batch_id = ? AND session_date = ?')
      .get(tenantId, batchId, date) as { id: string } | undefined;

    const isUpdate = Boolean(session);
    const sessionId = session ? session.id : uid();

    if (!session) {
      db.prepare(
        `INSERT INTO attendance_sessions (id, tenant_id, batch_id, session_date, recorded_by_user_id, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(sessionId, tenantId, batchId, date, req.auth!.userId, notes, ts, ts);
    } else {
      db.prepare('UPDATE attendance_sessions SET notes = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
        notes,
        ts,
        sessionId,
        tenantId
      );
    }

    for (const r of records) {
      if (!validStatuses.includes(r.status)) continue;
      db.prepare(
        `INSERT INTO attendance_records (id, tenant_id, session_id, student_id, status, remarks, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, student_id) DO UPDATE SET status = excluded.status, remarks = excluded.remarks, updated_at = excluded.updated_at`
      ).run(uid(), tenantId, sessionId, r.studentId, r.status, String(r.remarks || ''), ts);
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'attendance',
      recordId: sessionId,
      action: isUpdate ? 'attendance_updated' : 'attendance_recorded',
      newValues: { batchId, date, count: records.length },
    });

    return { sessionId, isUpdate };
  })();

  res.json({ ok: true, ...outcome });
});

// =========================================================================
// FEES & PAYMENTS (IMMUTABLE TRANSACTIONS + AUTHORIZED ADJUSTMENTS)
// =========================================================================

tenantOpsRouter.get('/fees', requirePermission('viewPayments'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const status = String(req.query.status || '').trim();
  const where = ['f.tenant_id = ?'];
  const params: any[] = [tenantId];

  if (status && status !== 'all') {
    where.push('f.status = ?');
    params.push(status);
  }

  const fees = db
    .prepare(
      `SELECT f.*, s.full_name as student_name, s.student_code, c.name as course_name,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.fee_assignment_id = f.id AND p.status = 'completed'), 0) as paid_amount
       FROM fee_assignments f
       JOIN students s ON s.id = f.student_id
       LEFT JOIN courses c ON c.id = f.course_id
       WHERE ${where.join(' AND ')}
       ORDER BY f.due_date DESC`
    )
    .all(...params) as Array<Record<string, any>>;

  const payments = db
    .prepare(
      `SELECT p.*, s.full_name as student_name, s.student_code, u.full_name as recorded_by_name
       FROM payments p
       JOIN students s ON s.id = p.student_id
       LEFT JOIN users u ON u.id = p.recorded_by_user_id
       WHERE p.tenant_id = ?
       ORDER BY p.payment_date DESC, p.created_at DESC
       LIMIT 100`
    )
    .all(tenantId) as Array<Record<string, any>>;

  const mappedFees = fees.map((f) => {
    const netDue = Math.max(0, roundMoney(f.amount - f.discount + f.late_fee));
    const paid = roundMoney(f.paid_amount || 0);
    return {
      id: f.id,
      studentId: f.student_id,
      studentCode: f.student_code,
      studentName: f.student_name,
      courseId: f.course_id,
      courseName: f.course_name || '—',
      title: f.title,
      feePeriod: f.fee_period,
      amount: roundMoney(f.amount),
      discount: roundMoney(f.discount),
      lateFee: roundMoney(f.late_fee),
      netDue,
      paidAmount: paid,
      balance: Math.max(0, roundMoney(netDue - paid)),
      dueDate: f.due_date,
      status: f.status,
      notes: f.notes,
    };
  });

  res.json({
    fees: mappedFees,
    payments: payments.map((p) => ({
      id: p.id,
      studentId: p.student_id,
      studentCode: p.student_code,
      studentName: p.student_name,
      feeAssignmentId: p.fee_assignment_id,
      receiptNumber: p.receipt_number,
      amount: roundMoney(p.amount),
      paymentDate: p.payment_date,
      paymentMethod: p.payment_method,
      feePeriod: p.fee_period,
      referenceNumber: p.reference_number,
      notes: p.notes,
      recordedByName: p.recorded_by_name || 'Admin',
      status: p.status,
      voidReason: p.void_reason,
      createdAt: p.created_at,
    })),
  });
});

tenantOpsRouter.post('/fees/assignments', requirePermission('recordPayments'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const studentId = String(req.body?.studentId || '').trim();
  const amount = Number(req.body?.amount || 0);
  const dueDate = String(req.body?.dueDate || '').trim();
  const title = String(req.body?.title || 'Monthly Tuition').trim();
  const feePeriod = String(req.body?.feePeriod || nowIso().slice(0, 7)).trim();

  if (!studentId || amount <= 0 || !dueDate) {
    res.status(400).json({ error: 'Student, positive fee amount, and due date are required.' });
    return;
  }

  const student = db.prepare('SELECT id, course_id FROM students WHERE id = ? AND tenant_id = ?').get(studentId, tenantId) as
    | { id: string; course_id: string | null }
    | undefined;
  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const id = uid();
  const ts = nowIso();
  const discount = Math.max(0, Number(req.body?.discount || 0));
  const lateFee = Math.max(0, Number(req.body?.lateFee || 0));
  const initialStatus = dueDate < ts.slice(0, 10) ? 'overdue' : 'unpaid';

  db.prepare(
    `INSERT INTO fee_assignments (
       id, tenant_id, student_id, course_id, title, fee_period, amount, discount, late_fee, due_date, status, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    tenantId,
    studentId,
    req.body?.courseId || student.course_id,
    title,
    feePeriod,
    roundMoney(amount),
    roundMoney(discount),
    roundMoney(lateFee),
    dueDate,
    initialStatus,
    String(req.body?.notes || '').trim(),
    ts,
    ts
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'fee_assignment',
    recordId: id,
    action: 'fee_assigned',
    newValues: { studentId, title, amount: roundMoney(amount), dueDate },
  });

  res.status(201).json({ id });
});

tenantOpsRouter.post('/payments', requirePermission('recordPayments'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const studentId = String(req.body?.studentId || '').trim();
  const feeAssignmentId = req.body?.feeAssignmentId ? String(req.body.feeAssignmentId) : null;
  const amount = roundMoney(Number(req.body?.amount || 0));
  const paymentDate = String(req.body?.paymentDate || nowIso().slice(0, 10)).trim();
  const paymentMethod = String(req.body?.paymentMethod || 'cash');
  const feePeriod = String(req.body?.feePeriod || paymentDate.slice(0, 7)).trim();
  const referenceNumber = String(req.body?.referenceNumber || '').trim();

  if (!studentId || amount <= 0) {
    res.status(400).json({ error: 'Student and positive payment amount are required.' });
    return;
  }

  const student = db.prepare('SELECT id, full_name FROM students WHERE id = ? AND tenant_id = ?').get(studentId, tenantId) as
    | { id: string; full_name: string }
    | undefined;
  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  // Duplicate submission guard within 30 seconds for identical student, amount, and date
  const thirtySecAgo = new Date(Date.now() - 30_000).toISOString();
  const recentDup = db
    .prepare(
      `SELECT id FROM payments
       WHERE tenant_id = ? AND student_id = ? AND amount = ? AND payment_date = ? AND created_at > ? AND status = 'completed'`
    )
    .get(tenantId, studentId, amount, paymentDate, thirtySecAgo);
  if (recentDup && !req.body?.allowDuplicate) {
    res.status(409).json({ error: 'An identical payment was just recorded. Please check payment history before submitting again.' });
    return;
  }

  const result = db.transaction(() => {
    const settings = db
      .prepare('SELECT receipt_prefix, next_receipt_seq FROM tenant_settings WHERE tenant_id = ?')
      .get(tenantId) as { receipt_prefix: string; next_receipt_seq: number } | undefined;
    const prefix = settings?.receipt_prefix || 'RCPT';
    const seq = settings?.next_receipt_seq || 1001;
    const receiptNumber = `${prefix}-${seq}`;

    db.prepare('UPDATE tenant_settings SET next_receipt_seq = ?, updated_at = ? WHERE tenant_id = ?').run(
      seq + 1,
      nowIso(),
      tenantId
    );

    const id = uid();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO payments (
         id, tenant_id, student_id, fee_assignment_id, receipt_number, amount, payment_date,
         payment_method, fee_period, reference_number, notes, recorded_by_user_id, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`
    ).run(
      id,
      tenantId,
      studentId,
      feeAssignmentId,
      receiptNumber,
      amount,
      paymentDate,
      paymentMethod,
      feePeriod,
      referenceNumber,
      String(req.body?.notes || '').trim(),
      req.auth!.userId,
      ts
    );

    if (feeAssignmentId) {
      recomputeFeeStatus(feeAssignmentId, tenantId);
    }

    db.prepare(
      `INSERT INTO notifications (id, tenant_id, target_role, type, title, message, link_path, is_read, created_at)
       VALUES (?, ?, 'tenant_admin', 'payment', 'Payment Recorded', ?, '/fees', 0, ?)`
    ).run(uid(), tenantId, `${receiptNumber} (${amount.toFixed(2)}) received from ${student.full_name}.`, ts);

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'payment',
      recordId: id,
      action: 'payment_recorded',
      newValues: { receiptNumber, studentId, amount, paymentMethod },
    });

    return { id, receiptNumber };
  })();

  res.status(201).json(result);
});

tenantOpsRouter.post('/payments/:id/adjust', requirePermission('editPayments'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const adjustmentType = String(req.body?.adjustmentType || 'void');
  const reason = String(req.body?.reason || '').trim();
  const newAmount = req.body?.newAmount !== undefined ? roundMoney(Number(req.body.newAmount)) : 0;

  if (!reason) {
    res.status(400).json({ error: 'A clear authorization reason is required for payment adjustments.' });
    return;
  }

  const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!payment) {
    res.status(404).json({ error: 'Payment record not found.' });
    return;
  }
  if (payment.status === 'voided') {
    res.status(400).json({ error: 'This payment has already been voided.' });
    return;
  }

  const ts = nowIso();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO payment_adjustments (
         id, tenant_id, payment_id, adjustment_type, previous_amount, new_amount, reason, authorized_by_user_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid(),
      tenantId,
      id,
      adjustmentType,
      payment.amount,
      adjustmentType === 'void' ? 0 : newAmount,
      reason,
      req.auth!.userId,
      ts
    );

    if (adjustmentType === 'void') {
      db.prepare(`UPDATE payments SET status = 'voided', void_reason = ? WHERE id = ? AND tenant_id = ?`).run(
        reason,
        id,
        tenantId
      );
    } else {
      db.prepare(`UPDATE payments SET amount = ? WHERE id = ? AND tenant_id = ?`).run(newAmount, id, tenantId);
    }

    if (payment.fee_assignment_id) {
      recomputeFeeStatus(payment.fee_assignment_id, tenantId);
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'payment',
      recordId: id,
      action: adjustmentType === 'void' ? 'payment_voided' : 'payment_adjusted',
      previousValues: { amount: payment.amount, status: payment.status },
      newValues: { adjustmentType, newAmount: adjustmentType === 'void' ? 0 : newAmount, reason },
    });
  })();

  res.json({ ok: true });
});

// =========================================================================
// EXPENSES
// =========================================================================

tenantOpsRouter.get('/expenses', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const category = String(req.query.category || '').trim();
  const where = [`tenant_id = ? AND status = 'active'`];
  const params: any[] = [tenantId];

  if (category && category !== 'all') {
    where.push('category = ?');
    params.push(category);
  }

  const rows = db
    .prepare(
      `SELECT e.*, u.full_name as created_by_name
       FROM expenses e
       LEFT JOIN users u ON u.id = e.created_by_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY e.expense_date DESC, e.created_at DESC`
    )
    .all(...params) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      amount: roundMoney(r.amount),
      expenseDate: r.expense_date,
      paymentMethod: r.payment_method,
      description: r.description,
      reference: r.reference,
      status: r.status,
      createdByName: r.created_by_name || 'Admin',
      createdAt: r.created_at,
    }))
  );
});

tenantOpsRouter.post('/expenses', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const title = String(req.body?.title || '').trim();
  const amount = roundMoney(Number(req.body?.amount || 0));
  if (!title || amount <= 0) {
    res.status(400).json({ error: 'Expense title and positive amount are required.' });
    return;
  }

  const id = uid();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO expenses (
       id, tenant_id, title, category, amount, expense_date, payment_method, description, reference, status, created_by_user_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(
    id,
    tenantId,
    title,
    String(req.body?.category || 'other'),
    amount,
    String(req.body?.expenseDate || ts.slice(0, 10)),
    String(req.body?.paymentMethod || 'bank_transfer'),
    String(req.body?.description || '').trim(),
    String(req.body?.reference || '').trim(),
    req.auth!.userId,
    ts,
    ts
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'expense',
    recordId: id,
    action: 'expense_created',
    newValues: { title, amount },
  });

  res.status(201).json({ id });
});

tenantOpsRouter.patch('/expenses/:id/void', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM expenses WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Expense not found.' });
    return;
  }
  db.prepare(`UPDATE expenses SET status = 'voided', updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
    nowIso(),
    id,
    tenantId
  );
  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'expense',
    recordId: id,
    action: 'expense_voided',
    previousValues: { title: existing.title, amount: existing.amount },
  });
  res.json({ ok: true });
});

// =========================================================================
// TIMETABLE & NOTICES
// =========================================================================

tenantOpsRouter.get('/timetable', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT t.*, b.name as batch_name, c.name as course_name, tc.full_name as teacher_name
       FROM timetable_entries t
       LEFT JOIN batches b ON b.id = t.batch_id
       LEFT JOIN courses c ON c.id = t.course_id
       LEFT JOIN teachers tc ON tc.id = t.teacher_id
       WHERE t.tenant_id = ?
       ORDER BY t.start_time ASC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      batchId: r.batch_id,
      batchName: r.batch_name || 'General Session',
      courseId: r.course_id,
      courseName: r.course_name || '—',
      teacherId: r.teacher_id,
      teacherName: r.teacher_name || 'Unassigned',
      dayOfWeek: r.day_of_week,
      startTime: r.start_time,
      endTime: r.end_time,
      roomOrLink: r.room_or_link,
      status: r.status,
      notes: r.notes,
    }))
  );
});

tenantOpsRouter.post('/timetable', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const dayOfWeek = String(req.body?.dayOfWeek || '').trim();
  const startTime = String(req.body?.startTime || '').trim();
  const endTime = String(req.body?.endTime || '').trim();
  const teacherId = req.body?.teacherId ? String(req.body.teacherId) : null;

  if (!dayOfWeek || !startTime || !endTime || startTime >= endTime) {
    res.status(400).json({ error: 'Valid day of week, start time, and end time are required.' });
    return;
  }

  if (teacherId && !req.body?.confirmConflict) {
    const conflicts = db
      .prepare(
        `SELECT t.start_time, t.end_time, b.name as batch_name
         FROM timetable_entries t
         LEFT JOIN batches b ON b.id = t.batch_id
         WHERE t.tenant_id = ? AND t.teacher_id = ? AND t.day_of_week = ? AND t.status = 'scheduled'`
      )
      .all(tenantId, teacherId, dayOfWeek) as Array<Record<string, any>>;
    const hit = conflicts.find((c) => startTime < c.end_time && c.start_time < endTime);
    if (hit) {
      res.status(409).json({
        error: `Teacher conflict on ${dayOfWeek} (${hit.batch_name || 'Class'} ${hit.start_time}–${hit.end_time}).`,
        conflict: true,
      });
      return;
    }
  }

  const id = uid();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO timetable_entries (id, tenant_id, batch_id, course_id, teacher_id, day_of_week, start_time, end_time, room_or_link, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?)`
  ).run(
    id,
    tenantId,
    req.body?.batchId || null,
    req.body?.courseId || null,
    teacherId,
    dayOfWeek,
    startTime,
    endTime,
    String(req.body?.roomOrLink || '').trim(),
    String(req.body?.notes || '').trim(),
    ts,
    ts
  );

  res.status(201).json({ id });
});

tenantOpsRouter.patch('/timetable/:id', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM timetable_entries WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Schedule entry not found.' });
    return;
  }
  db.prepare('UPDATE timetable_entries SET status = ?, room_or_link = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
    req.body?.status ?? existing.status,
    req.body?.roomOrLink ?? existing.room_or_link,
    nowIso(),
    id,
    tenantId
  );
  res.json({ ok: true });
});

tenantOpsRouter.get('/notices', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT n.*, u.full_name as created_by_name
       FROM notices n
       LEFT JOIN users u ON u.id = n.created_by_user_id
       WHERE n.tenant_id = ?
       ORDER BY CASE n.status WHEN 'active' THEN 0 ELSE 1 END, n.created_at DESC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      message: r.message,
      priority: r.priority,
      status: r.status,
      expiryDate: r.expiry_date,
      createdByName: r.created_by_name || 'Admin',
      createdAt: r.created_at,
    }))
  );
});

tenantOpsRouter.post('/notices', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const title = String(req.body?.title || '').trim();
  const message = String(req.body?.message || '').trim();
  if (!title || !message) {
    res.status(400).json({ error: 'Notice title and message are required.' });
    return;
  }

  const id = uid();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO notices (id, tenant_id, title, message, priority, status, expiry_date, created_by_user_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
  ).run(
    id,
    tenantId,
    title,
    message,
    String(req.body?.priority || 'normal'),
    req.body?.expiryDate ? String(req.body.expiryDate) : null,
    req.auth!.userId,
    ts,
    ts
  );
  res.status(201).json({ id });
});

tenantOpsRouter.patch('/notices/:id', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  db.prepare('UPDATE notices SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
    String(req.body?.status || 'archived'),
    nowIso(),
    id,
    tenantId
  );
  res.json({ ok: true });
});

// =========================================================================
// REPORTS & AUDIT HISTORY
// =========================================================================

tenantOpsRouter.get('/reports/summary', requirePermission('viewReports'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const fromDate = String(req.query.from || '2000-01-01');
  const toDate = String(req.query.to || '2099-12-31');

  const studentsByStatus = db
    .prepare(`SELECT status, COUNT(*) as count FROM students WHERE tenant_id = ? GROUP BY status`)
    .all(tenantId);

  const studentsByCourse = db
    .prepare(
      `SELECT COALESCE(c.name, 'Unassigned') as courseName, COUNT(s.id) as count
       FROM students s LEFT JOIN courses c ON c.id = s.course_id
       WHERE s.tenant_id = ? AND s.status != 'archived'
       GROUP BY c.id`
    )
    .all(tenantId);

  const admissionsByStatus = db
    .prepare(
      `SELECT status, COUNT(*) as count FROM admissions
       WHERE tenant_id = ? AND application_date BETWEEN ? AND ?
       GROUP BY status`
    )
    .all(tenantId, fromDate, toDate);

  const attendanceSummary = db
    .prepare(
      `SELECT ar.status, COUNT(*) as count
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ats.id = ar.session_id
       WHERE ar.tenant_id = ? AND ats.session_date BETWEEN ? AND ?
       GROUP BY ar.status`
    )
    .all(tenantId, fromDate, toDate);

  const revenueTotal = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total FROM payments
         WHERE tenant_id = ? AND status = 'completed' AND payment_date BETWEEN ? AND ?`
      )
      .get(tenantId, fromDate, toDate) as { total: number }
  ).total;

  const expenseTotal = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total FROM expenses
         WHERE tenant_id = ? AND status = 'active' AND expense_date BETWEEN ? AND ?`
      )
      .get(tenantId, fromDate, toDate) as { total: number }
  ).total;

  const outstandingRows = db
    .prepare(
      `SELECT f.id, s.full_name as student_name, s.student_code, f.title, f.fee_period, f.due_date,
              (f.amount - f.discount + f.late_fee) as net_due,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.fee_assignment_id = f.id AND p.status = 'completed'), 0) as paid
       FROM fee_assignments f
       JOIN students s ON s.id = f.student_id
       WHERE f.tenant_id = ? AND f.status IN ('unpaid','partial','overdue')`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json({
    studentsByStatus,
    studentsByCourse,
    admissionsByStatus,
    attendanceSummary,
    financial: {
      revenueTotal: roundMoney(revenueTotal),
      expenseTotal: roundMoney(expenseTotal),
      netSurplus: roundMoney(revenueTotal - expenseTotal),
      outstandingItems: outstandingRows
        .map((r) => ({
          id: r.id,
          studentCode: r.student_code,
          studentName: r.student_name,
          title: r.title,
          feePeriod: r.fee_period,
          dueDate: r.due_date,
          balance: Math.max(0, roundMoney(r.net_due - r.paid)),
        }))
        .filter((r) => r.balance > 0),
    },
  });
});

tenantOpsRouter.get('/audit-logs', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 120`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      actorName: r.actor_name,
      recordType: r.record_type,
      recordId: r.record_id,
      action: r.action,
      previousValues: r.previous_values_json ? JSON.parse(r.previous_values_json) : null,
      newValues: r.new_values_json ? JSON.parse(r.new_values_json) : null,
      createdAt: r.created_at,
    }))
  );
});

// =========================================================================
// SETTINGS: PROFILE, BRANDING, THEMES, PREFERENCES, CONFIG, STAFF, INTEGRATIONS
// =========================================================================

tenantOpsRouter.get('/settings/all', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const bundle = getTenantBundle(tenantId);

  const staff = db
    .prepare(
      `SELECT u.id, u.email, u.username, u.full_name, u.is_active, m.role, m.permissions_json, m.status as membership_status
       FROM tenant_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  const credentials = db
    .prepare(
      `SELECT id, label, source_name, key_prefix, is_active, rate_limit_per_min, created_at, revoked_at
       FROM integration_credentials
       WHERE tenant_id = ?
       ORDER BY created_at DESC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  const integrationEvents = db
    .prepare(
      `SELECT id, source, status, payload_summary, error_message, created_at
       FROM integration_events
       WHERE tenant_id = ?
       ORDER BY created_at DESC LIMIT 20`
    )
    .all(tenantId);

  res.json({
    ...bundle,
    staff: staff.map((s) => ({
      id: s.id,
      email: s.email,
      username: s.username,
      fullName: s.full_name,
      isActive: Boolean(s.is_active),
      role: s.role,
      membershipStatus: s.membership_status,
      permissions: JSON.parse(s.permissions_json || '{}'),
    })),
    integrations: {
      credentials: credentials.map((c) => ({
        id: c.id,
        label: c.label,
        sourceName: c.source_name,
        keyPrefix: c.key_prefix,
        isActive: Boolean(c.is_active),
        rateLimitPerMin: c.rate_limit_per_min,
        createdAt: c.created_at,
        revokedAt: c.revoked_at,
      })),
      events: integrationEvents,
    },
  });
});

tenantOpsRouter.put('/settings/profile', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Academy name is required.' });
    return;
  }

  db.prepare(
    `UPDATE tenants
     SET name = ?, short_name = ?, email = ?, phone = ?, whatsapp = ?, address = ?,
         website = ?, about_text = ?, currency = ?, timezone = ?, date_format = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    String(req.body?.shortName || name).trim(),
    String(req.body?.email || '').trim(),
    String(req.body?.phone || '').trim(),
    String(req.body?.whatsapp || '').trim(),
    String(req.body?.address || '').trim(),
    String(req.body?.website || '').trim(),
    String(req.body?.aboutText || '').trim(),
    String(req.body?.currency || 'USD').trim().toUpperCase(),
    String(req.body?.timezone || 'UTC').trim(),
    String(req.body?.dateFormat || 'YYYY-MM-DD').trim(),
    nowIso(),
    tenantId
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'tenant_profile',
    recordId: tenantId,
    action: 'academy_profile_updated',
    newValues: { name, currency: req.body?.currency, timezone: req.body?.timezone },
  });

  res.json({ ok: true, ...getTenantBundle(tenantId) });
});

tenantOpsRouter.put('/settings/branding', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const logoLightData = req.body?.logoLightData ?? null;
  const logoDarkData = req.body?.logoDarkData ?? null;
  const faviconData = req.body?.faviconData ?? null;

  // Validate image payloads (base64 data URLs <= 1.5MB)
  for (const img of [logoLightData, logoDarkData, faviconData]) {
    if (img !== null && typeof img === 'string') {
      if (!img.startsWith('data:image/')) {
        res.status(400).json({ error: 'Uploaded logo must be a valid image file (PNG, JPG, SVG, or WebP).' });
        return;
      }
      if (img.length > 2_000_000) {
        res.status(400).json({ error: 'Logo file size must be under 1.5 MB.' });
        return;
      }
    }
  }

  db.prepare(
    `UPDATE tenant_branding
     SET display_name = ?, logo_light_data = ?, logo_dark_data = ?, logo_fit = ?, favicon_data = ?, login_tagline = ?, updated_at = ?
     WHERE tenant_id = ?`
  ).run(
    String(req.body?.displayName || '').trim(),
    logoLightData,
    logoDarkData,
    req.body?.logoFit === 'cover' ? 'cover' : 'contain',
    faviconData,
    String(req.body?.loginTagline || '').trim(),
    nowIso(),
    tenantId
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'tenant_branding',
    recordId: tenantId,
    action: 'branding_updated',
  });

  res.json({ ok: true, ...getTenantBundle(tenantId) });
});

tenantOpsRouter.put('/settings/theme', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const allowedPresets = ['ocean-blue', 'emerald', 'violet', 'slate', 'warm-sand', 'custom'];
  const preset = allowedPresets.includes(req.body?.preset) ? req.body.preset : 'ocean-blue';

  db.prepare(
    `UPDATE tenant_theme_settings
     SET preset = ?, primary_color = ?, accent_color = ?, secondary_color = ?, neutral_bg = ?,
         sidebar_style = ?, color_mode = ?, table_density = ?, default_dashboard_view = ?, updated_at = ?
     WHERE tenant_id = ?`
  ).run(
    preset,
    String(req.body?.primaryColor || '#1D4ED8'),
    String(req.body?.accentColor || '#0284C7'),
    String(req.body?.secondaryColor || '#334155'),
    String(req.body?.neutralBg || '#F8FAFC'),
    ['light', 'dark', 'tinted'].includes(req.body?.sidebarStyle) ? req.body.sidebarStyle : 'light',
    ['light', 'dark', 'system'].includes(req.body?.colorMode) ? req.body.colorMode : 'light',
    req.body?.tableDensity === 'compact' ? 'compact' : 'comfortable',
    String(req.body?.defaultDashboardView || 'overview'),
    nowIso(),
    tenantId
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'tenant_theme',
    recordId: tenantId,
    action: 'theme_updated',
    newValues: { preset, colorMode: req.body?.colorMode, sidebarStyle: req.body?.sidebarStyle },
  });

  res.json({ ok: true, ...getTenantBundle(tenantId) });
});

tenantOpsRouter.put('/settings/config', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  db.prepare(
    `UPDATE tenant_settings
     SET student_id_prefix = ?, receipt_prefix = ?, batch_prefix = ?, default_fee_frequency = ?,
         late_fee_enabled = ?, attendance_auto_lock_days = ?, updated_at = ?
     WHERE tenant_id = ?`
  ).run(
    String(req.body?.studentIdPrefix || 'STU').trim().toUpperCase(),
    String(req.body?.receiptPrefix || 'RCPT').trim().toUpperCase(),
    String(req.body?.batchPrefix || 'BATCH').trim().toUpperCase(),
    String(req.body?.defaultFeeFrequency || 'monthly'),
    req.body?.lateFeeEnabled ? 1 : 0,
    Math.max(1, Number(req.body?.attendanceAutoLockDays || 30)),
    nowIso(),
    tenantId
  );
  res.json({ ok: true, ...getTenantBundle(tenantId) });
});

tenantOpsRouter.post('/settings/staff', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const fullName = String(req.body?.fullName || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const role: TenantRole = req.body?.role === 'admin' ? 'admin' : 'staff';

  if (!fullName || !email || !username || password.length < 8) {
    res.status(400).json({ error: 'Name, email, username, and password (min 8 chars) are required.' });
    return;
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)')
    .get(email, username);
  if (dup) {
    res.status(409).json({ error: 'Email or username is already registered.' });
    return;
  }

  const permissions: TenantPermissions = {
    ...DEFAULT_PERMISSIONS_BY_ROLE[role],
    ...(req.body?.permissions || {}),
  };
  const userId = uid();
  const ts = nowIso();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, email, username, password_hash, full_name, platform_role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'tenant_user', 1, ?, ?)`
    ).run(userId, email, username, hashPassword(password), fullName, ts, ts);

    db.prepare(
      `INSERT INTO tenant_memberships (id, tenant_id, user_id, role, permissions_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(uid(), tenantId, userId, role, JSON.stringify(permissions), ts, ts);

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'staff_user',
      recordId: userId,
      action: 'user_created',
      newValues: { fullName, email, role },
    });
  })();

  res.status(201).json({ id: userId });
});

tenantOpsRouter.patch('/settings/staff/:userId', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { userId } = req.params;
  if (userId === req.auth!.userId && req.body?.status === 'disabled') {
    res.status(400).json({ error: 'You cannot disable your own administrator account.' });
    return;
  }
  const existing = db
    .prepare('SELECT * FROM tenant_memberships WHERE tenant_id = ? AND user_id = ?')
    .get(tenantId, userId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Staff member not found.' });
    return;
  }
  if (existing.role === 'owner' && req.body?.role && req.body.role !== 'owner') {
    res.status(400).json({ error: 'The Academy Owner role cannot be downgraded.' });
    return;
  }

  const nextRole: TenantRole = existing.role === 'owner' ? 'owner' : req.body?.role === 'admin' ? 'admin' : 'staff';
  const nextPerms = req.body?.permissions
    ? JSON.stringify(req.body.permissions)
    : existing.permissions_json;
  const nextStatus = req.body?.status === 'disabled' ? 'disabled' : 'active';

  db.prepare(
    'UPDATE tenant_memberships SET role = ?, permissions_json = ?, status = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ?'
  ).run(nextRole, nextPerms, nextStatus, nowIso(), tenantId, userId);

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'staff_user',
    recordId: userId,
    action: 'user_permissions_changed',
    newValues: { role: nextRole, status: nextStatus },
  });

  res.json({ ok: true });
});

tenantOpsRouter.post('/settings/integrations/keys', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const label = String(req.body?.label || 'Website Admission Form').trim();
  const sourceName = String(req.body?.sourceName || 'website').trim();

  const rawKey = `aos_live_${generateSecureToken().slice(0, 32)}`;
  const keyPrefix = rawKey.slice(0, 14) + '...';
  const id = uid();

  db.prepare(
    `INSERT INTO integration_credentials (id, tenant_id, label, source_name, api_key_hash, key_prefix, is_active, rate_limit_per_min, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 30, ?)`
  ).run(id, tenantId, label, sourceName, hashToken(rawKey), keyPrefix, nowIso());

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'integration_key',
    recordId: id,
    action: 'integration_key_created',
    newValues: { label, sourceName, keyPrefix },
  });

  res.status(201).json({ id, label, sourceName, keyPrefix, apiKeyOnce: rawKey });
});

tenantOpsRouter.post('/settings/integrations/keys/:id/revoke', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  db.prepare(
    'UPDATE integration_credentials SET is_active = 0, revoked_at = ? WHERE id = ? AND tenant_id = ?'
  ).run(nowIso(), id, tenantId);
  res.json({ ok: true });
});

tenantOpsRouter.get('/settings/export-json', requirePermission('manageSettings'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const bundle = getTenantBundle(tenantId);
  const students = db.prepare('SELECT * FROM students WHERE tenant_id = ?').all(tenantId);
  const teachers = db.prepare('SELECT * FROM teachers WHERE tenant_id = ?').all(tenantId);
  const courses = db.prepare('SELECT * FROM courses WHERE tenant_id = ?').all(tenantId);
  const batches = db.prepare('SELECT * FROM batches WHERE tenant_id = ?').all(tenantId);
  const admissions = db.prepare('SELECT * FROM admissions WHERE tenant_id = ?').all(tenantId);
  const feeAssignments = db.prepare('SELECT * FROM fee_assignments WHERE tenant_id = ?').all(tenantId);
  const payments = db.prepare('SELECT * FROM payments WHERE tenant_id = ?').all(tenantId);
  const expenses = db.prepare('SELECT * FROM expenses WHERE tenant_id = ?').all(tenantId);

  res.json({
    exportedAt: nowIso(),
    ...bundle,
    records: { students, teachers, courses, batches, admissions, feeAssignments, payments, expenses },
  });
});
