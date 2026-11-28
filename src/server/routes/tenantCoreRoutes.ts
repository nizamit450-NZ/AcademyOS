import express from 'express';
import { logAudit, requirePermission, requireTenantAuth } from '../auth.ts';
import { db, nowIso, uid } from '../db.ts';

export const tenantCoreRouter = express.Router();
tenantCoreRouter.use(requireTenantAuth);

function timesOverlap(s1: string, e1: string, s2: string, e2: string): boolean {
  return s1 < e2 && s2 < e1;
}

function findTeacherScheduleConflicts(params: {
  tenantId: string;
  teacherId: string;
  days: string[];
  startTime: string;
  endTime: string;
  excludeBatchId?: string;
}): Array<{ batchName: string; day: string; time: string }> {
  if (!params.teacherId || params.days.length === 0) return [];
  const otherBatches = db
    .prepare(
      `SELECT id, name, days_of_week_json, start_time, end_time
       FROM batches
       WHERE tenant_id = ? AND teacher_id = ? AND status = 'active' AND id != ?`
    )
    .all(params.tenantId, params.teacherId, params.excludeBatchId || '') as Array<Record<string, any>>;

  const conflicts: Array<{ batchName: string; day: string; time: string }> = [];
  for (const b of otherBatches) {
    let bDays: string[] = [];
    try {
      bDays = JSON.parse(b.days_of_week_json || '[]');
    } catch {
      bDays = [];
    }
    const commonDays = params.days.filter((d) => bDays.includes(d));
    if (commonDays.length > 0 && timesOverlap(params.startTime, params.endTime, b.start_time, b.end_time)) {
      for (const day of commonDays) {
        conflicts.push({
          batchName: b.name,
          day,
          time: `${b.start_time}–${b.end_time}`,
        });
      }
    }
  }
  return conflicts;
}

// =========================================================================
// DASHBOARD & GLOBAL SEARCH & NOTIFICATIONS
// =========================================================================

tenantCoreRouter.get('/dashboard', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });

  const studentCounts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status != 'archived' THEN 1 ELSE 0 END) as total_students,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_students
       FROM students WHERE tenant_id = ?`
    )
    .get(tenantId) as Record<string, number>;

  const activeTeachers = (
    db.prepare(`SELECT COUNT(*) as cnt FROM teachers WHERE tenant_id = ? AND status = 'active'`).get(tenantId) as {
      cnt: number;
    }
  ).cnt;

  const activeCourses = (
    db.prepare(`SELECT COUNT(*) as cnt FROM courses WHERE tenant_id = ? AND status = 'active'`).get(tenantId) as {
      cnt: number;
    }
  ).cnt;

  const pendingAdmissions = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM admissions
         WHERE tenant_id = ? AND status IN ('new','contacted','follow_up','trial_scheduled','trial_completed','approved')`
      )
      .get(tenantId) as { cnt: number }
  ).cnt;

  const todaysClassesRows = db
    .prepare(
      `SELECT t.*, b.name as batch_name, c.name as course_name, tc.full_name as teacher_name
       FROM timetable_entries t
       LEFT JOIN batches b ON b.id = t.batch_id
       LEFT JOIN courses c ON c.id = t.course_id
       LEFT JOIN teachers tc ON tc.id = t.teacher_id
       WHERE t.tenant_id = ? AND t.day_of_week = ? AND t.status = 'scheduled'
       ORDER BY t.start_time ASC`
    )
    .all(tenantId, weekday) as Array<Record<string, any>>;

  const monthlyCollected = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total FROM payments
         WHERE tenant_id = ? AND status = 'completed' AND payment_date LIKE ?`
      )
      .get(tenantId, `${monthPrefix}%`) as { total: number }
  ).total;

  // Calculate outstanding fees accurately from fee_assignments minus completed payments linked to them
  const feeRows = db
    .prepare(
      `SELECT f.id, (f.amount - f.discount + f.late_fee) as net_due,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.fee_assignment_id = f.id AND p.status = 'completed'), 0) as paid
       FROM fee_assignments f
       WHERE f.tenant_id = ? AND f.status IN ('unpaid','partial','overdue')`
    )
    .all(tenantId) as Array<{ id: string; net_due: number; paid: number }>;

  const outstandingFees = feeRows.reduce((acc, r) => acc + Math.max(0, r.net_due - r.paid), 0);

  const recentAdmissions = db
    .prepare(
      `SELECT a.id, a.application_code, a.applicant_name, a.status, a.application_date, a.source, c.name as course_name
       FROM admissions a
       LEFT JOIN courses c ON c.id = a.course_id
       WHERE a.tenant_id = ?
       ORDER BY a.created_at DESC LIMIT 5`
    )
    .all(tenantId);

  const recentPayments = db
    .prepare(
      `SELECT p.id, p.receipt_number, p.amount, p.payment_date, p.payment_method, s.full_name as student_name
       FROM payments p
       JOIN students s ON s.id = p.student_id
       WHERE p.tenant_id = ? AND p.status = 'completed'
       ORDER BY p.created_at DESC LIMIT 5`
    )
    .all(tenantId);

  const activeNotices = db
    .prepare(
      `SELECT id, title, message, priority, created_at, expiry_date
       FROM notices
       WHERE tenant_id = ? AND status = 'active'
       ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, created_at DESC
       LIMIT 4`
    )
    .all(tenantId);

  const activeBatchesCount = (
    db.prepare(`SELECT COUNT(*) as cnt FROM batches WHERE tenant_id = ? AND status = 'active'`).get(tenantId) as {
      cnt: number;
    }
  ).cnt;

  const tenantSettings = db
    .prepare('SELECT onboarding_dismissed FROM tenant_settings WHERE tenant_id = ?')
    .get(tenantId) as { onboarding_dismissed: number } | undefined;
  const branding = db
    .prepare('SELECT logo_light_data, logo_dark_data FROM tenant_branding WHERE tenant_id = ?')
    .get(tenantId) as { logo_light_data: string | null; logo_dark_data: string | null } | undefined;

  // Monthly revenue series (last 6 months from real payment records)
  const monthlySeries: Array<{ month: string; collected: number; expenses: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    const ym = d.toISOString().slice(0, 7);
    const col = (
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE tenant_id = ? AND status = 'completed' AND payment_date LIKE ?`
        )
        .get(tenantId, `${ym}%`) as { total: number }
    ).total;
    const exp = (
      db
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE tenant_id = ? AND status = 'active' AND expense_date LIKE ?`
        )
        .get(tenantId, `${ym}%`) as { total: number }
    ).total;
    monthlySeries.push({ month: ym, collected: Math.round(col * 100) / 100, expenses: Math.round(exp * 100) / 100 });
  }

  const facultyPreview = db
    .prepare(
      `SELECT id, teacher_code, full_name, email, phone, subjects, status
       FROM teachers
       WHERE tenant_id = ? AND status = 'active'
       ORDER BY created_at DESC LIMIT 5`
    )
    .all(tenantId) as Array<Record<string, any>>;

  const feeTrackerRows = db
    .prepare(
      `SELECT f.id, f.title, f.fee_period, f.due_date, f.status,
              (f.amount - f.discount + f.late_fee) as net_due,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.fee_assignment_id = f.id AND p.status = 'completed'), 0) as paid_amount,
              s.full_name as student_name
       FROM fee_assignments f
       JOIN students s ON s.id = f.student_id
       WHERE f.tenant_id = ? AND f.status != 'void'
       ORDER BY CASE f.status WHEN 'overdue' THEN 0 WHEN 'partial' THEN 1 WHEN 'unpaid' THEN 2 ELSE 3 END, f.due_date ASC
       LIMIT 8`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json({
    kpis: {
      totalStudents: studentCounts.total_students || 0,
      activeStudents: studentCounts.active_students || 0,
      activeTeachers,
      activeCourses,
      activeBatches: activeBatchesCount,
      pendingAdmissions,
      todaysClassesCount: todaysClassesRows.length,
      monthlyCollected: Math.round(monthlyCollected * 100) / 100,
      outstandingFees: Math.round(outstandingFees * 100) / 100,
    },
    todaysClasses: todaysClassesRows.map((r) => ({
      id: r.id,
      batchName: r.batch_name,
      courseName: r.course_name,
      teacherName: r.teacher_name,
      startTime: r.start_time,
      endTime: r.end_time,
      roomOrLink: r.room_or_link,
    })),
    facultyPreview: facultyPreview.map((t) => ({
      id: t.id,
      teacherCode: t.teacher_code,
      fullName: t.full_name,
      email: t.email,
      phone: t.phone,
      subjects: t.subjects,
      status: t.status,
    })),
    feeTracker: feeTrackerRows.map((f) => ({
      id: f.id,
      title: f.title,
      feePeriod: f.fee_period,
      dueDate: f.due_date,
      status: f.status,
      netDue: Math.round((Number(f.net_due) || 0) * 100) / 100,
      paidAmount: Math.round((Number(f.paid_amount) || 0) * 100) / 100,
      studentName: f.student_name,
    })),
    recentAdmissions,
    recentPayments,
    activeNotices,
    monthlySeries,
    onboarding: {
      dismissed: Boolean(tenantSettings?.onboarding_dismissed),
      hasLogo: Boolean(branding?.logo_light_data || branding?.logo_dark_data),
      hasCourse: activeCourses > 0,
      hasTeacher: activeTeachers > 0,
      hasBatch: activeBatchesCount > 0,
      hasStudent: (studentCounts.total_students || 0) > 0,
    },
  });
});

tenantCoreRouter.post('/dashboard/dismiss-onboarding', (req, res) => {
  db.prepare('UPDATE tenant_settings SET onboarding_dismissed = 1, updated_at = ? WHERE tenant_id = ?').run(
    nowIso(),
    req.auth!.tenantId!
  );
  res.json({ ok: true });
});

tenantCoreRouter.get('/search', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const q = String(req.query.q || '').trim();
  if (!q || q.length < 2) {
    res.json({ students: [], admissions: [], teachers: [], courses: [], batches: [] });
    return;
  }
  const like = `%${q}%`;

  const students = db
    .prepare(
      `SELECT id, student_code, full_name, primary_phone, status FROM students
       WHERE tenant_id = ? AND (full_name LIKE ? OR student_code LIKE ? OR primary_phone LIKE ? OR email LIKE ?)
       LIMIT 6`
    )
    .all(tenantId, like, like, like, like);

  const admissions = db
    .prepare(
      `SELECT id, application_code, applicant_name, phone, status FROM admissions
       WHERE tenant_id = ? AND (applicant_name LIKE ? OR application_code LIKE ? OR phone LIKE ? OR email LIKE ?)
       LIMIT 5`
    )
    .all(tenantId, like, like, like, like);

  const teachers = db
    .prepare(
      `SELECT id, teacher_code, full_name, subjects, status FROM teachers
       WHERE tenant_id = ? AND (full_name LIKE ? OR teacher_code LIKE ? OR subjects LIKE ?)
       LIMIT 5`
    )
    .all(tenantId, like, like, like);

  const courses = db
    .prepare(
      `SELECT id, code, name, category, status FROM courses
       WHERE tenant_id = ? AND (name LIKE ? OR code LIKE ? OR category LIKE ?)
       LIMIT 5`
    )
    .all(tenantId, like, like, like);

  const batches = db
    .prepare(
      `SELECT id, name, start_time, end_time, status FROM batches
       WHERE tenant_id = ? AND name LIKE ?
       LIMIT 5`
    )
    .all(tenantId, like);

  res.json({ students, admissions, teachers, courses, batches });
});

tenantCoreRouter.get('/notifications', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT * FROM notifications
       WHERE tenant_id = ? AND target_role = 'tenant_admin'
       ORDER BY created_at DESC LIMIT 40`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      message: r.message,
      linkPath: r.link_path,
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
    }))
  );
});

tenantCoreRouter.post('/notifications/mark-read', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const id = req.body?.id ? String(req.body.id) : null;
  if (id) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND tenant_id = ? AND target_role = 'tenant_admin'`).run(
      id,
      tenantId
    );
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE tenant_id = ? AND target_role = 'tenant_admin'`).run(tenantId);
  }
  res.json({ ok: true });
});

// =========================================================================
// ADMISSIONS MANAGEMENT + SAFE CONVERSION TO STUDENT
// =========================================================================

tenantCoreRouter.get('/admissions', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const status = String(req.query.status || '').trim();
  const search = String(req.query.search || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(5, Number(req.query.limit || 15)));
  const offset = (page - 1) * limit;

  const where: string[] = ['a.tenant_id = ?'];
  const params: any[] = [tenantId];

  if (status && status !== 'all') {
    where.push('a.status = ?');
    params.push(status);
  }
  if (search) {
    where.push('(a.applicant_name LIKE ? OR a.application_code LIKE ? OR a.phone LIKE ? OR a.email LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }

  const total = (
    db.prepare(`SELECT COUNT(*) as cnt FROM admissions a WHERE ${where.join(' AND ')}`).get(...params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `SELECT a.*, c.name as course_name
       FROM admissions a
       LEFT JOIN courses c ON c.id = a.course_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Array<Record<string, any>>;

  res.json({
    items: rows.map((r) => ({
      id: r.id,
      applicationCode: r.application_code,
      applicantName: r.applicant_name,
      guardianName: r.guardian_name,
      phone: r.phone,
      email: r.email,
      dobOrAge: r.dob_or_age,
      gender: r.gender,
      courseId: r.course_id,
      courseName: r.course_name || r.course_interest_text || '—',
      courseInterestText: r.course_interest_text,
      preferredTiming: r.preferred_timing,
      learningPreference: r.learning_preference,
      message: r.message,
      source: r.source,
      applicationDate: r.application_date,
      status: r.status,
      followUpDate: r.follow_up_date,
      internalRemarks: r.internal_remarks,
      convertedStudentId: r.converted_student_id,
      statusHistory: JSON.parse(r.status_history_json || '[]'),
      createdAt: r.created_at,
    })),
    total,
    page,
    limit,
  });
});

tenantCoreRouter.post('/admissions', requirePermission('manageAdmissions'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const applicantName = String(req.body?.applicantName || '').trim();
  const phone = String(req.body?.phone || '').trim();
  if (!applicantName || !phone) {
    res.status(400).json({ error: 'Applicant name and phone number are required.' });
    return;
  }

  const count = (db.prepare('SELECT COUNT(*) as cnt FROM admissions WHERE tenant_id = ?').get(tenantId) as { cnt: number }).cnt;
  const code = `ADM-${101 + count}`;
  const id = uid();
  const ts = nowIso();
  const courseId = req.body?.courseId ? String(req.body.courseId) : null;
  let courseInterest = String(req.body?.courseInterestText || '').trim();
  if (courseId && !courseInterest) {
    const c = db.prepare('SELECT name FROM courses WHERE id = ? AND tenant_id = ?').get(courseId, tenantId) as
      | { name: string }
      | undefined;
    if (c) courseInterest = c.name;
  }

  const statusHistory = [{ status: 'new', at: ts, by: req.auth!.fullName }];

  db.prepare(
    `INSERT INTO admissions (
       id, tenant_id, application_code, applicant_name, guardian_name, phone, email, dob_or_age, gender,
       course_id, course_interest_text, preferred_timing, learning_preference, message, source,
       application_date, status, follow_up_date, internal_remarks, status_history_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?)`
  ).run(
    id,
    tenantId,
    code,
    applicantName,
    String(req.body?.guardianName || '').trim(),
    phone,
    String(req.body?.email || '').trim(),
    String(req.body?.dobOrAge || '').trim(),
    String(req.body?.gender || '').trim(),
    courseId,
    courseInterest,
    String(req.body?.preferredTiming || '').trim(),
    String(req.body?.learningPreference || 'online').trim(),
    String(req.body?.message || '').trim(),
    String(req.body?.source || 'manual').trim(),
    String(req.body?.applicationDate || ts.slice(0, 10)),
    req.body?.followUpDate ? String(req.body.followUpDate) : null,
    String(req.body?.internalRemarks || '').trim(),
    JSON.stringify(statusHistory),
    ts,
    ts
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'admission',
    recordId: id,
    action: 'admission_created',
    newValues: { code, applicantName, phone },
  });

  res.status(201).json({ id, applicationCode: code });
});

tenantCoreRouter.patch('/admissions/:id', requirePermission('manageAdmissions'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM admissions WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Admission record not found.' });
    return;
  }

  const ts = nowIso();
  const nextStatus = req.body?.status ? String(req.body.status) : existing.status;
  const history: any[] = JSON.parse(existing.status_history_json || '[]');
  if (nextStatus !== existing.status) {
    history.push({ status: nextStatus, at: ts, by: req.auth!.fullName });
  }

  db.prepare(
    `UPDATE admissions
     SET applicant_name = ?, guardian_name = ?, phone = ?, email = ?, dob_or_age = ?, gender = ?,
         course_id = ?, preferred_timing = ?, learning_preference = ?, status = ?, follow_up_date = ?,
         internal_remarks = ?, status_history_json = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    req.body?.applicantName ?? existing.applicant_name,
    req.body?.guardianName ?? existing.guardian_name,
    req.body?.phone ?? existing.phone,
    req.body?.email ?? existing.email,
    req.body?.dobOrAge ?? existing.dob_or_age,
    req.body?.gender ?? existing.gender,
    req.body?.courseId !== undefined ? req.body.courseId || null : existing.course_id,
    req.body?.preferredTiming ?? existing.preferred_timing,
    req.body?.learningPreference ?? existing.learning_preference,
    nextStatus,
    req.body?.followUpDate !== undefined ? req.body.followUpDate || null : existing.follow_up_date,
    req.body?.internalRemarks ?? existing.internal_remarks,
    JSON.stringify(history),
    ts,
    id,
    tenantId
  );

  if (nextStatus !== existing.status) {
    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'admission',
      recordId: id,
      action: 'admission_status_changed',
      previousValues: { status: existing.status },
      newValues: { status: nextStatus },
    });
  }

  res.json({ ok: true });
});

tenantCoreRouter.post('/admissions/:id/convert', requirePermission('manageAdmissions'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;

  const result = db.transaction(() => {
    const adm = db.prepare('SELECT * FROM admissions WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
      | Record<string, any>
      | undefined;
    if (!adm) return { error: 'Admission record not found.', code: 404 };

    const alreadyStudent = db
      .prepare('SELECT id, student_code FROM students WHERE source_admission_id = ? AND tenant_id = ?')
      .get(id, tenantId) as { id: string; student_code: string } | undefined;

    if (adm.converted_student_id || alreadyStudent) {
      return {
        error: 'This admission has already been converted into a student record.',
        code: 409,
      };
    }

    const settings = db
      .prepare('SELECT student_id_prefix FROM tenant_settings WHERE tenant_id = ?')
      .get(tenantId) as { student_id_prefix: string } | undefined;
    const prefix = settings?.student_id_prefix || 'STU';
    const stuCount = (db.prepare('SELECT COUNT(*) as cnt FROM students WHERE tenant_id = ?').get(tenantId) as { cnt: number })
      .cnt;
    const studentCode = `${prefix}-${1001 + stuCount}`;
    const studentId = uid();
    const ts = nowIso();

    const courseId = req.body?.courseId || adm.course_id || null;
    const batchId = req.body?.batchId || null;
    let teacherId = req.body?.teacherId || null;
    let monthlyFee = Number(req.body?.monthlyFee ?? 0);

    if (courseId) {
      const course = db
        .prepare('SELECT fee_amount, assigned_teacher_id FROM courses WHERE id = ? AND tenant_id = ?')
        .get(courseId, tenantId) as { fee_amount: number; assigned_teacher_id: string | null } | undefined;
      if (course) {
        if (!monthlyFee) monthlyFee = course.fee_amount;
        if (!teacherId) teacherId = course.assigned_teacher_id;
      }
    }

    db.prepare(
      `INSERT INTO students (
         id, tenant_id, student_code, full_name, guardian_name, primary_phone, email,
         enrollment_date, course_id, batch_id, teacher_id, status, fee_plan, monthly_fee, discount,
         notes, source_admission_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'monthly', ?, 0, ?, ?, ?, ?)`
    ).run(
      studentId,
      tenantId,
      studentCode,
      adm.applicant_name,
      adm.guardian_name,
      adm.phone,
      adm.email,
      ts.slice(0, 10),
      courseId,
      batchId,
      teacherId,
      monthlyFee,
      `Converted from ${adm.application_code}`,
      adm.id,
      ts,
      ts
    );

    if (batchId) {
      db.prepare(
        `INSERT OR IGNORE INTO batch_students (id, tenant_id, batch_id, student_id, enrolled_at, status)
         VALUES (?, ?, ?, ?, ?, 'active')`
      ).run(uid(), tenantId, batchId, studentId, ts.slice(0, 10));
    }

    const history: any[] = JSON.parse(adm.status_history_json || '[]');
    history.push({ status: 'enrolled', at: ts, by: req.auth!.fullName });

    db.prepare(
      `UPDATE admissions
       SET status = 'enrolled', converted_student_id = ?, status_history_json = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(studentId, JSON.stringify(history), ts, id, tenantId);

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'admission',
      recordId: id,
      action: 'admission_converted_to_student',
      newValues: { studentId, studentCode },
    });

    return { ok: true, studentId, studentCode };
  })();

  if ('error' in result) {
    res.status(result.code ?? 400).json({ error: result.error });
    return;
  }
  res.json(result);
});

// =========================================================================
// STUDENTS MANAGEMENT + PROFILE + CSV IMPORT/EXPORT
// =========================================================================

tenantCoreRouter.get('/students', requirePermission('viewStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const status = String(req.query.status || '').trim();
  const courseId = String(req.query.courseId || '').trim();
  const search = String(req.query.search || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(5, Number(req.query.limit || 15)));
  const offset = (page - 1) * limit;

  const where: string[] = ['s.tenant_id = ?'];
  const params: any[] = [tenantId];

  if (status && status !== 'all') {
    where.push('s.status = ?');
    params.push(status);
  } else if (!status) {
    where.push(`s.status != 'archived'`);
  }

  if (courseId && courseId !== 'all') {
    where.push('s.course_id = ?');
    params.push(courseId);
  }

  if (search) {
    where.push('(s.full_name LIKE ? OR s.student_code LIKE ? OR s.primary_phone LIKE ? OR s.guardian_name LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }

  const total = (
    db.prepare(`SELECT COUNT(*) as cnt FROM students s WHERE ${where.join(' AND ')}`).get(...params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `SELECT s.*, c.name as course_name, b.name as batch_name, t.full_name as teacher_name
       FROM students s
       LEFT JOIN courses c ON c.id = s.course_id
       LEFT JOIN batches b ON b.id = s.batch_id
       LEFT JOIN teachers t ON t.id = s.teacher_id
       WHERE ${where.join(' AND ')}
       ORDER BY s.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Array<Record<string, any>>;

  res.json({
    items: rows.map((r) => ({
      id: r.id,
      studentCode: r.student_code,
      fullName: r.full_name,
      guardianName: r.guardian_name,
      primaryPhone: r.primary_phone,
      alternatePhone: r.alternate_phone,
      email: r.email,
      dob: r.dob,
      address: r.address,
      enrollmentDate: r.enrollment_date,
      courseId: r.course_id,
      courseName: r.course_name || 'Unassigned',
      batchId: r.batch_id,
      batchName: r.batch_name || 'Unassigned',
      teacherId: r.teacher_id,
      teacherName: r.teacher_name || 'Unassigned',
      status: r.status,
      feePlan: r.fee_plan,
      monthlyFee: r.monthly_fee,
      discount: r.discount,
      notes: r.notes,
      sourceAdmissionId: r.source_admission_id,
      createdAt: r.created_at,
    })),
    total,
    page,
    limit,
  });
});

tenantCoreRouter.get('/students/:id', requirePermission('viewStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;

  const s = db
    .prepare(
      `SELECT s.*, c.name as course_name, b.name as batch_name, t.full_name as teacher_name
       FROM students s
       LEFT JOIN courses c ON c.id = s.course_id
       LEFT JOIN batches b ON b.id = s.batch_id
       LEFT JOIN teachers t ON t.id = s.teacher_id
       WHERE s.id = ? AND s.tenant_id = ?`
    )
    .get(id, tenantId) as Record<string, any> | undefined;

  if (!s) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const attendance = db
    .prepare(
      `SELECT ar.id, ar.status, ar.remarks, ats.session_date, b.name as batch_name
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ats.id = ar.session_id
       LEFT JOIN batches b ON b.id = ats.batch_id
       WHERE ar.student_id = ? AND ar.tenant_id = ?
       ORDER BY ats.session_date DESC LIMIT 30`
    )
    .all(id, tenantId);

  const fees = db
    .prepare(
      `SELECT f.*,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.fee_assignment_id = f.id AND p.status = 'completed'), 0) as paid_amount
       FROM fee_assignments f
       WHERE f.student_id = ? AND f.tenant_id = ?
       ORDER BY f.due_date DESC`
    )
    .all(id, tenantId);

  const payments = db
    .prepare(
      `SELECT p.* FROM payments p
       WHERE p.student_id = ? AND p.tenant_id = ?
       ORDER BY p.payment_date DESC, p.created_at DESC`
    )
    .all(id, tenantId);

  const admission = s.source_admission_id
    ? db
        .prepare('SELECT id, application_code, application_date, source, status FROM admissions WHERE id = ? AND tenant_id = ?')
        .get(s.source_admission_id, tenantId)
    : null;

  const history = db
    .prepare(
      `SELECT id, actor_name, action, previous_values_json, new_values_json, created_at
       FROM audit_logs
       WHERE tenant_id = ? AND record_type = 'student' AND record_id = ?
       ORDER BY created_at DESC LIMIT 25`
    )
    .all(tenantId, id);

  res.json({
    student: {
      id: s.id,
      studentCode: s.student_code,
      fullName: s.full_name,
      guardianName: s.guardian_name,
      primaryPhone: s.primary_phone,
      alternatePhone: s.alternate_phone,
      email: s.email,
      dob: s.dob,
      address: s.address,
      enrollmentDate: s.enrollment_date,
      courseId: s.course_id,
      courseName: s.course_name,
      batchId: s.batch_id,
      batchName: s.batch_name,
      teacherId: s.teacher_id,
      teacherName: s.teacher_name,
      status: s.status,
      feePlan: s.fee_plan,
      monthlyFee: s.monthly_fee,
      discount: s.discount,
      notes: s.notes,
      sourceAdmissionId: s.source_admission_id,
      createdAt: s.created_at,
    },
    attendance,
    fees,
    payments,
    admission,
    history,
  });
});

tenantCoreRouter.post('/students', requirePermission('manageStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const fullName = String(req.body?.fullName || '').trim();
  const primaryPhone = String(req.body?.primaryPhone || '').trim();

  if (!fullName || !primaryPhone) {
    res.status(400).json({ error: 'Student full name and primary phone number are required.' });
    return;
  }

  const duplicate = db
    .prepare(`SELECT id, full_name FROM students WHERE tenant_id = ? AND primary_phone = ? AND status != 'archived'`)
    .get(tenantId, primaryPhone) as { id: string; full_name: string } | undefined;

  if (duplicate && !req.body?.allowDuplicatePhone) {
    res.status(409).json({ error: `A student with this phone number already exists (${duplicate.full_name}).` });
    return;
  }

  const settings = db
    .prepare('SELECT student_id_prefix FROM tenant_settings WHERE tenant_id = ?')
    .get(tenantId) as { student_id_prefix: string } | undefined;
  const prefix = settings?.student_id_prefix || 'STU';
  const stuCount = (db.prepare('SELECT COUNT(*) as cnt FROM students WHERE tenant_id = ?').get(tenantId) as { cnt: number })
    .cnt;
  const studentCode = `${prefix}-${1001 + stuCount}`;
  const id = uid();
  const ts = nowIso();
  const batchId = req.body?.batchId ? String(req.body.batchId) : null;

  db.transaction(() => {
    db.prepare(
      `INSERT INTO students (
         id, tenant_id, student_code, full_name, guardian_name, primary_phone, alternate_phone,
         email, dob, address, enrollment_date, course_id, batch_id, teacher_id, status,
         fee_plan, monthly_fee, discount, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      tenantId,
      studentCode,
      fullName,
      String(req.body?.guardianName || '').trim(),
      primaryPhone,
      String(req.body?.alternatePhone || '').trim(),
      String(req.body?.email || '').trim(),
      String(req.body?.dob || '').trim(),
      String(req.body?.address || '').trim(),
      String(req.body?.enrollmentDate || ts.slice(0, 10)),
      req.body?.courseId ? String(req.body.courseId) : null,
      batchId,
      req.body?.teacherId ? String(req.body.teacherId) : null,
      String(req.body?.status || 'active'),
      String(req.body?.feePlan || 'monthly'),
      Number(req.body?.monthlyFee || 0),
      Number(req.body?.discount || 0),
      String(req.body?.notes || '').trim(),
      ts,
      ts
    );

    if (batchId) {
      db.prepare(
        `INSERT OR IGNORE INTO batch_students (id, tenant_id, batch_id, student_id, enrolled_at, status)
         VALUES (?, ?, ?, ?, ?, 'active')`
      ).run(uid(), tenantId, batchId, id, ts.slice(0, 10));
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'student',
      recordId: id,
      action: 'student_created',
      newValues: { studentCode, fullName, primaryPhone },
    });
  })();

  res.status(201).json({ id, studentCode });
});

tenantCoreRouter.put('/students/:id', requirePermission('manageStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM students WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const ts = nowIso();
  const nextBatchId = req.body?.batchId !== undefined ? req.body.batchId || null : existing.batch_id;

  db.transaction(() => {
    db.prepare(
      `UPDATE students
       SET full_name = ?, guardian_name = ?, primary_phone = ?, alternate_phone = ?,
           email = ?, dob = ?, address = ?, enrollment_date = ?, course_id = ?, batch_id = ?,
           teacher_id = ?, status = ?, fee_plan = ?, monthly_fee = ?, discount = ?, notes = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(
      req.body?.fullName ?? existing.full_name,
      req.body?.guardianName ?? existing.guardian_name,
      req.body?.primaryPhone ?? existing.primary_phone,
      req.body?.alternatePhone ?? existing.alternate_phone,
      req.body?.email ?? existing.email,
      req.body?.dob ?? existing.dob,
      req.body?.address ?? existing.address,
      req.body?.enrollmentDate ?? existing.enrollment_date,
      req.body?.courseId !== undefined ? req.body.courseId || null : existing.course_id,
      nextBatchId,
      req.body?.teacherId !== undefined ? req.body.teacherId || null : existing.teacher_id,
      req.body?.status ?? existing.status,
      req.body?.feePlan ?? existing.fee_plan,
      req.body?.monthlyFee !== undefined ? Number(req.body.monthlyFee) : existing.monthly_fee,
      req.body?.discount !== undefined ? Number(req.body.discount) : existing.discount,
      req.body?.notes ?? existing.notes,
      ts,
      id,
      tenantId
    );

    if (nextBatchId && nextBatchId !== existing.batch_id) {
      db.prepare(
        `INSERT OR IGNORE INTO batch_students (id, tenant_id, batch_id, student_id, enrolled_at, status)
         VALUES (?, ?, ?, ?, ?, 'active')`
      ).run(uid(), tenantId, nextBatchId, id, ts.slice(0, 10));
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'student',
      recordId: id,
      action: req.body?.status === 'archived' && existing.status !== 'archived' ? 'student_archived' : 'student_updated',
      previousValues: { fullName: existing.full_name, status: existing.status, monthlyFee: existing.monthly_fee },
      newValues: {
        fullName: req.body?.fullName ?? existing.full_name,
        status: req.body?.status ?? existing.status,
        monthlyFee: req.body?.monthlyFee !== undefined ? Number(req.body.monthlyFee) : existing.monthly_fee,
      },
    });
  })();

  res.json({ ok: true });
});

// CSV Import Preview & Confirm
tenantCoreRouter.post('/students/import/preview', requirePermission('manageStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows: Array<Record<string, string>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'No CSV rows found to preview.' });
    return;
  }

  const existingPhones = new Set(
    (
      db.prepare(`SELECT primary_phone FROM students WHERE tenant_id = ? AND status != 'archived'`).all(tenantId) as Array<{
        primary_phone: string;
      }>
    ).map((r) => r.primary_phone.trim())
  );

  const preview = rows.slice(0, 200).map((row, idx) => {
    const fullName = String(row.fullName || row['Full Name'] || row.full_name || '').trim();
    const phone = String(row.phone || row['Phone'] || row.primary_phone || '').trim();
    const errors: string[] = [];
    if (!fullName) errors.push('Missing full name');
    if (!phone) errors.push('Missing phone');
    const isDuplicate = phone ? existingPhones.has(phone) : false;
    if (isDuplicate) errors.push('Phone already exists in active students');

    return {
      rowIndex: idx + 1,
      fullName,
      guardianName: String(row.guardianName || row['Guardian Name'] || '').trim(),
      phone,
      email: String(row.email || row['Email'] || '').trim(),
      courseName: String(row.course || row['Course'] || '').trim(),
      batchName: String(row.batch || row['Batch'] || '').trim(),
      enrollmentDate: String(row.enrollmentDate || row['Enrollment Date'] || nowIso().slice(0, 10)).trim(),
      fee: Number(row.fee || row['Fee'] || 0) || 0,
      valid: errors.length === 0,
      errors,
    };
  });

  res.json({
    totalRows: preview.length,
    validCount: preview.filter((p) => p.valid).length,
    errorCount: preview.filter((p) => !p.valid).length,
    preview,
  });
});

tenantCoreRouter.post('/students/import/confirm', requirePermission('manageStudents'), (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows: Array<Record<string, any>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const validRows = rows.filter((r) => r.valid && r.fullName && r.phone);
  if (validRows.length === 0) {
    res.status(400).json({ error: 'No valid student rows selected for import.' });
    return;
  }

  const settings = db
    .prepare('SELECT student_id_prefix FROM tenant_settings WHERE tenant_id = ?')
    .get(tenantId) as { student_id_prefix: string } | undefined;
  const prefix = settings?.student_id_prefix || 'STU';
  let stuCount = (db.prepare('SELECT COUNT(*) as cnt FROM students WHERE tenant_id = ?').get(tenantId) as { cnt: number })
    .cnt;
  const ts = nowIso();

  const courses = db.prepare('SELECT id, name FROM courses WHERE tenant_id = ?').all(tenantId) as Array<{
    id: string;
    name: string;
  }>;
  const batches = db.prepare('SELECT id, name FROM batches WHERE tenant_id = ?').all(tenantId) as Array<{
    id: string;
    name: string;
  }>;

  let imported = 0;
  db.transaction(() => {
    for (const r of validRows) {
      stuCount += 1;
      const studentCode = `${prefix}-${1000 + stuCount}`;
      const matchedCourse = courses.find((c) => c.name.toLowerCase() === String(r.courseName || '').toLowerCase());
      const matchedBatch = batches.find((b) => b.name.toLowerCase() === String(r.batchName || '').toLowerCase());
      const studentId = uid();

      db.prepare(
        `INSERT INTO students (
           id, tenant_id, student_code, full_name, guardian_name, primary_phone, email,
           enrollment_date, course_id, batch_id, status, fee_plan, monthly_fee, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'monthly', ?, ?, ?)`
      ).run(
        studentId,
        tenantId,
        studentCode,
        String(r.fullName).trim(),
        String(r.guardianName || '').trim(),
        String(r.phone).trim(),
        String(r.email || '').trim(),
        String(r.enrollmentDate || ts.slice(0, 10)),
        matchedCourse?.id || null,
        matchedBatch?.id || null,
        Number(r.fee || 0),
        ts,
        ts
      );
      if (matchedBatch) {
        db.prepare(
          `INSERT OR IGNORE INTO batch_students (id, tenant_id, batch_id, student_id, enrolled_at, status)
           VALUES (?, ?, ?, ?, ?, 'active')`
        ).run(uid(), tenantId, matchedBatch.id, studentId, ts.slice(0, 10));
      }
      imported += 1;
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'student',
      recordId: tenantId,
      action: 'students_csv_imported',
      newValues: { importedCount: imported },
    });
  })();

  res.json({ ok: true, importedCount: imported });
});

// =========================================================================
// TEACHERS
// =========================================================================

tenantCoreRouter.get('/teachers', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const status = String(req.query.status || '').trim();
  const where = ['t.tenant_id = ?'];
  const params: any[] = [tenantId];

  if (status && status !== 'all') {
    where.push('t.status = ?');
    params.push(status);
  } else if (!status) {
    where.push(`t.status != 'archived'`);
  }

  const rows = db
    .prepare(
      `SELECT t.*,
              (SELECT COUNT(*) FROM batches b WHERE b.teacher_id = t.id AND b.status = 'active') as batch_count,
              (SELECT COUNT(*) FROM students s WHERE s.teacher_id = t.id AND s.status = 'active') as student_count
       FROM teachers t
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at DESC`
    )
    .all(...params) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      teacherCode: r.teacher_code,
      fullName: r.full_name,
      phone: r.phone,
      email: r.email,
      address: r.address,
      joiningDate: r.joining_date,
      subjects: r.subjects,
      availability: r.availability,
      salaryArrangement: r.salary_arrangement,
      status: r.status,
      notes: r.notes,
      batchCount: r.batch_count || 0,
      studentCount: r.student_count || 0,
      createdAt: r.created_at,
    }))
  );
});

tenantCoreRouter.post('/teachers', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const fullName = String(req.body?.fullName || '').trim();
  const phone = String(req.body?.phone || '').trim();
  if (!fullName || !phone) {
    res.status(400).json({ error: 'Teacher name and phone number are required.' });
    return;
  }

  const count = (db.prepare('SELECT COUNT(*) as cnt FROM teachers WHERE tenant_id = ?').get(tenantId) as { cnt: number }).cnt;
  const code = `TCH-${String(count + 1).padStart(2, '0')}`;
  const id = uid();
  const ts = nowIso();

  db.prepare(
    `INSERT INTO teachers (
       id, tenant_id, teacher_code, full_name, phone, email, address, joining_date,
       subjects, availability, salary_arrangement, status, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(
    id,
    tenantId,
    code,
    fullName,
    phone,
    String(req.body?.email || '').trim(),
    String(req.body?.address || '').trim(),
    String(req.body?.joiningDate || ts.slice(0, 10)),
    String(req.body?.subjects || '').trim(),
    String(req.body?.availability || '').trim(),
    String(req.body?.salaryArrangement || '').trim(),
    String(req.body?.notes || '').trim(),
    ts,
    ts
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'teacher',
    recordId: id,
    action: 'teacher_created',
    newValues: { code, fullName },
  });

  res.status(201).json({ id, teacherCode: code });
});

tenantCoreRouter.put('/teachers/:id', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM teachers WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Teacher not found.' });
    return;
  }

  db.prepare(
    `UPDATE teachers
     SET full_name = ?, phone = ?, email = ?, address = ?, joining_date = ?,
         subjects = ?, availability = ?, salary_arrangement = ?, status = ?, notes = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    req.body?.fullName ?? existing.full_name,
    req.body?.phone ?? existing.phone,
    req.body?.email ?? existing.email,
    req.body?.address ?? existing.address,
    req.body?.joiningDate ?? existing.joining_date,
    req.body?.subjects ?? existing.subjects,
    req.body?.availability ?? existing.availability,
    req.body?.salaryArrangement ?? existing.salary_arrangement,
    req.body?.status ?? existing.status,
    req.body?.notes ?? existing.notes,
    nowIso(),
    id,
    tenantId
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'teacher',
    recordId: id,
    action: 'teacher_updated',
    previousValues: { fullName: existing.full_name, status: existing.status },
    newValues: { fullName: req.body?.fullName ?? existing.full_name, status: req.body?.status ?? existing.status },
  });

  res.json({ ok: true });
});

// =========================================================================
// COURSES
// =========================================================================

tenantCoreRouter.get('/courses', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT c.*, t.full_name as teacher_name,
              (SELECT COUNT(*) FROM students s WHERE s.course_id = c.id AND s.status = 'active') as student_count
       FROM courses c
       LEFT JOIN teachers t ON t.id = c.assigned_teacher_id
       WHERE c.tenant_id = ? AND c.status != 'archived'
       ORDER BY c.created_at DESC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      category: r.category,
      description: r.description,
      duration: r.duration,
      totalSessions: r.total_sessions,
      feeAmount: r.fee_amount,
      feeType: r.fee_type,
      assignedTeacherId: r.assigned_teacher_id,
      teacherName: r.teacher_name || 'Unassigned',
      status: r.status,
      notes: r.notes,
      studentCount: r.student_count || 0,
    }))
  );
});

tenantCoreRouter.post('/courses', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const name = String(req.body?.name || '').trim();
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!name || !code) {
    res.status(400).json({ error: 'Course name and course code are required.' });
    return;
  }

  const dup = db.prepare('SELECT id FROM courses WHERE tenant_id = ? AND LOWER(code) = LOWER(?)').get(tenantId, code);
  if (dup) {
    res.status(409).json({ error: 'A course with that code already exists.' });
    return;
  }

  const id = uid();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO courses (
       id, tenant_id, code, name, category, description, duration, total_sessions,
       fee_amount, fee_type, assigned_teacher_id, status, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(
    id,
    tenantId,
    code,
    name,
    String(req.body?.category || 'General').trim(),
    String(req.body?.description || '').trim(),
    String(req.body?.duration || '').trim(),
    req.body?.totalSessions ? Number(req.body.totalSessions) : null,
    Number(req.body?.feeAmount || 0),
    String(req.body?.feeType || 'monthly'),
    req.body?.assignedTeacherId ? String(req.body.assignedTeacherId) : null,
    String(req.body?.notes || '').trim(),
    ts,
    ts
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'course',
    recordId: id,
    action: 'course_created',
    newValues: { code, name },
  });

  res.status(201).json({ id, code });
});

tenantCoreRouter.put('/courses/:id', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM courses WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Course not found.' });
    return;
  }

  db.prepare(
    `UPDATE courses
     SET name = ?, category = ?, description = ?, duration = ?, total_sessions = ?,
         fee_amount = ?, fee_type = ?, assigned_teacher_id = ?, status = ?, notes = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    req.body?.name ?? existing.name,
    req.body?.category ?? existing.category,
    req.body?.description ?? existing.description,
    req.body?.duration ?? existing.duration,
    req.body?.totalSessions !== undefined ? (req.body.totalSessions ? Number(req.body.totalSessions) : null) : existing.total_sessions,
    req.body?.feeAmount !== undefined ? Number(req.body.feeAmount) : existing.fee_amount,
    req.body?.feeType ?? existing.fee_type,
    req.body?.assignedTeacherId !== undefined ? req.body.assignedTeacherId || null : existing.assigned_teacher_id,
    req.body?.status ?? existing.status,
    req.body?.notes ?? existing.notes,
    nowIso(),
    id,
    tenantId
  );

  logAudit({
    tenantId,
    actorUserId: req.auth!.userId,
    actorName: req.auth!.fullName,
    recordType: 'course',
    recordId: id,
    action: 'course_updated',
    previousValues: { name: existing.name, feeAmount: existing.fee_amount },
    newValues: { name: req.body?.name ?? existing.name, feeAmount: req.body?.feeAmount ?? existing.fee_amount },
  });

  res.json({ ok: true });
});

// =========================================================================
// BATCHES & CLASSES (WITH SCHEDULE CONFLICT DETECTION)
// =========================================================================

tenantCoreRouter.get('/batches', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const rows = db
    .prepare(
      `SELECT b.*, c.name as course_name, t.full_name as teacher_name,
              (SELECT COUNT(*) FROM batch_students bs WHERE bs.batch_id = b.id AND bs.status = 'active') as enrolled_count
       FROM batches b
       JOIN courses c ON c.id = b.course_id
       LEFT JOIN teachers t ON t.id = b.teacher_id
       WHERE b.tenant_id = ? AND b.status != 'archived'
       ORDER BY b.created_at DESC`
    )
    .all(tenantId) as Array<Record<string, any>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      courseId: r.course_id,
      courseName: r.course_name,
      teacherId: r.teacher_id,
      teacherName: r.teacher_name || 'Unassigned',
      startDate: r.start_date,
      endDate: r.end_date,
      daysOfWeek: JSON.parse(r.days_of_week_json || '[]'),
      startTime: r.start_time,
      endTime: r.end_time,
      capacity: r.capacity,
      enrolledCount: r.enrolled_count || 0,
      status: r.status,
      notes: r.notes,
    }))
  );
});

tenantCoreRouter.post('/batches', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const name = String(req.body?.name || '').trim();
  const courseId = String(req.body?.courseId || '').trim();
  const teacherId = req.body?.teacherId ? String(req.body.teacherId) : '';
  const daysOfWeek: string[] = Array.isArray(req.body?.daysOfWeek) ? req.body.daysOfWeek : [];
  const startTime = String(req.body?.startTime || '').trim();
  const endTime = String(req.body?.endTime || '').trim();

  if (!name || !courseId || daysOfWeek.length === 0 || !startTime || !endTime) {
    res.status(400).json({ error: 'Batch name, course, days of week, start time, and end time are required.' });
    return;
  }

  if (startTime >= endTime) {
    res.status(400).json({ error: 'End time must be after start time.' });
    return;
  }

  if (teacherId && !req.body?.confirmConflict) {
    const conflicts = findTeacherScheduleConflicts({
      tenantId,
      teacherId,
      days: daysOfWeek,
      startTime,
      endTime,
    });
    if (conflicts.length > 0) {
      res.status(409).json({
        error: `This batch conflicts with another scheduled class (${conflicts[0].batchName} on ${conflicts[0].day} ${conflicts[0].time}).`,
        conflict: true,
        conflicts,
      });
      return;
    }
  }

  const id = uid();
  const ts = nowIso();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO batches (
         id, tenant_id, name, course_id, teacher_id, start_date, end_date,
         days_of_week_json, start_time, end_time, capacity, status, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    ).run(
      id,
      tenantId,
      name,
      courseId,
      teacherId || null,
      String(req.body?.startDate || ts.slice(0, 10)),
      req.body?.endDate ? String(req.body.endDate) : null,
      JSON.stringify(daysOfWeek),
      startTime,
      endTime,
      req.body?.capacity ? Number(req.body.capacity) : null,
      String(req.body?.notes || '').trim(),
      ts,
      ts
    );

    // Automatically add scheduled timetable slots for this batch
    for (const day of daysOfWeek) {
      db.prepare(
        `INSERT INTO timetable_entries (id, tenant_id, batch_id, course_id, teacher_id, day_of_week, start_time, end_time, room_or_link, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 'scheduled', ?, ?, ?)`
      ).run(uid(), tenantId, id, courseId, teacherId || null, day, startTime, endTime, `Batch: ${name}`, ts, ts);
    }

    logAudit({
      tenantId,
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      recordType: 'batch',
      recordId: id,
      action: 'batch_created',
      newValues: { name, daysOfWeek, startTime, endTime },
    });
  })();

  res.status(201).json({ id });
});

tenantCoreRouter.put('/batches/:id', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM batches WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | Record<string, any>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Batch not found.' });
    return;
  }

  const teacherId = req.body?.teacherId !== undefined ? req.body.teacherId || '' : existing.teacher_id || '';
  const daysOfWeek: string[] = Array.isArray(req.body?.daysOfWeek)
    ? req.body.daysOfWeek
    : JSON.parse(existing.days_of_week_json || '[]');
  const startTime = req.body?.startTime ?? existing.start_time;
  const endTime = req.body?.endTime ?? existing.end_time;

  if (teacherId && !req.body?.confirmConflict && (req.body?.status ?? existing.status) === 'active') {
    const conflicts = findTeacherScheduleConflicts({
      tenantId,
      teacherId,
      days: daysOfWeek,
      startTime,
      endTime,
      excludeBatchId: id,
    });
    if (conflicts.length > 0) {
      res.status(409).json({
        error: `This batch conflicts with another scheduled class (${conflicts[0].batchName} on ${conflicts[0].day} ${conflicts[0].time}).`,
        conflict: true,
        conflicts,
      });
      return;
    }
  }

  db.prepare(
    `UPDATE batches
     SET name = ?, course_id = ?, teacher_id = ?, start_date = ?, end_date = ?,
         days_of_week_json = ?, start_time = ?, end_time = ?, capacity = ?, status = ?, notes = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    req.body?.name ?? existing.name,
    req.body?.courseId ?? existing.course_id,
    teacherId || null,
    req.body?.startDate ?? existing.start_date,
    req.body?.endDate !== undefined ? req.body.endDate || null : existing.end_date,
    JSON.stringify(daysOfWeek),
    startTime,
    endTime,
    req.body?.capacity !== undefined ? (req.body.capacity ? Number(req.body.capacity) : null) : existing.capacity,
    req.body?.status ?? existing.status,
    req.body?.notes ?? existing.notes,
    nowIso(),
    id,
    tenantId
  );

  res.json({ ok: true });
});

tenantCoreRouter.get('/batches/:id/students', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const rows = db
    .prepare(
      `SELECT s.id, s.student_code, s.full_name, s.primary_phone, s.status, bs.enrolled_at
       FROM batch_students bs
       JOIN students s ON s.id = bs.student_id
       WHERE bs.batch_id = ? AND bs.tenant_id = ? AND bs.status = 'active'
       ORDER BY s.full_name ASC`
    )
    .all(id, tenantId);
  res.json(rows);
});

tenantCoreRouter.post('/batches/:id/enroll', (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const { id } = req.params;
  const studentId = String(req.body?.studentId || '').trim();
  const batch = db.prepare('SELECT id, course_id, teacher_id FROM batches WHERE id = ? AND tenant_id = ?').get(id, tenantId) as
    | { id: string; course_id: string; teacher_id: string | null }
    | undefined;
  const student = db.prepare('SELECT id FROM students WHERE id = ? AND tenant_id = ?').get(studentId, tenantId);
  if (!batch || !student) {
    res.status(404).json({ error: 'Batch or student not found.' });
    return;
  }

  const ts = nowIso();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO batch_students (id, tenant_id, batch_id, student_id, enrolled_at, status)
       VALUES (?, ?, ?, ?, ?, 'active')
       ON CONFLICT(batch_id, student_id) DO UPDATE SET status = 'active'`
    ).run(uid(), tenantId, id, studentId, ts.slice(0, 10));

    db.prepare(`UPDATE students SET batch_id = ?, course_id = COALESCE(course_id, ?), teacher_id = COALESCE(teacher_id, ?), updated_at = ? WHERE id = ? AND tenant_id = ?`).run(
      id,
      batch.course_id,
      batch.teacher_id,
      ts,
      studentId,
      tenantId
    );
  })();

  res.json({ ok: true });
});
