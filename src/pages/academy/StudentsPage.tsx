import React, { useCallback, useEffect, useState } from 'react';
import { Download, GraduationCap, Plus, Search, Upload } from 'lucide-react';
import { DataTable, type ColumnDef, type RowAction } from '../../components/ui/DataTable';
import { ConfirmDialog, Drawer, Modal } from '../../components/ui/Modal';
import {
  Button,
  FormField,
  Input,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError, downloadCsv } from '../../services/api';

interface StudentRow {
  id: string;
  studentCode: string;
  fullName: string;
  guardianName: string;
  primaryPhone: string;
  alternatePhone: string;
  email: string;
  dob: string;
  address: string;
  enrollmentDate: string;
  courseId: string | null;
  courseName: string;
  batchId: string | null;
  batchName: string;
  teacherId: string | null;
  teacherName: string;
  status: string;
  feePlan: string;
  monthlyFee: number;
  discount: number;
  notes: string;
}

interface StudentDetailResponse {
  student: StudentRow;
  attendance: Array<{ id: string; session_date: string; status: string; batch_name: string; remarks: string }>;
  fees: Array<{ id: string; title: string; fee_period: string; amount: number; discount: number; paid_amount: number; due_date: string; status: string }>;
  payments: Array<{ id: string; receipt_number: string; amount: number; payment_date: string; payment_method: string; status: string }>;
  admission: { id: string; application_code: string; application_date: string; source: string } | null;
  history: Array<{ id: string; actor_name: string; action: string; created_at: string }>;
}

type ProfileTab = 'overview' | 'academic' | 'attendance' | 'fees' | 'payments' | 'history' | 'notes';

export function StudentsPage() {
  const { tenant } = useAuth();
  const { pushToast } = useToast();

  const [students, setStudents] = useState<StudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');

  const [courses, setCourses] = useState<Array<{ id: string; name: string; feeAmount: number }>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; fullName: string }>>([]);

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    fullName: '',
    guardianName: '',
    primaryPhone: '',
    email: '',
    enrollmentDate: new Date().toISOString().slice(0, 10),
    courseId: '',
    batchId: '',
    teacherId: '',
    status: 'active',
    monthlyFee: '0',
    discount: '0',
    notes: '',
  });

  // Archive Confirmation
  const [archiveTarget, setArchiveTarget] = useState<StudentRow | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Student Profile Drawer
  const [profileDetail, setProfileDetail] = useState<StudentDetailResponse | null>(null);
  const [profileTab, setProfileTab] = useState<ProfileTab>('overview');
  const [notesDraft, setNotesDraft] = useState('');

  // CSV Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    totalRows: number;
    validCount: number;
    errorCount: number;
    preview: any[];
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const currency = tenant?.currency || 'USD';
  const formatMoney = (v: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(v);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, cRes, bRes, tRes] = await Promise.all([
        api.get<{ items: StudentRow[] }>(
          `/api/students?status=${encodeURIComponent(statusFilter)}&courseId=${encodeURIComponent(courseFilter)}&search=${encodeURIComponent(search)}`
        ),
        api.get<Array<{ id: string; name: string; feeAmount: number }>>('/api/courses'),
        api.get<Array<{ id: string; name: string }>>('/api/batches'),
        api.get<Array<{ id: string; fullName: string }>>('/api/teachers'),
      ]);
      setStudents(sRes.items);
      setCourses(cRes);
      setBatches(bRes);
      setTeachers(tRes);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, courseFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  async function openProfile(studentId: string) {
    try {
      const detail = await api.get<StudentDetailResponse>(`/api/students/${studentId}`);
      setProfileDetail(detail);
      setProfileTab('overview');
      setNotesDraft(detail.student.notes || '');
    } catch (err) {
      pushToast({
        title: 'Unable to open student profile',
        message: err instanceof ApiError ? err.message : 'Try again.',
        variant: 'error',
      });
    }
  }

  function openNewModal() {
    setEditingId(null);
    setFormErrors({});
    setForm({
      fullName: '',
      guardianName: '',
      primaryPhone: '',
      email: '',
      enrollmentDate: new Date().toISOString().slice(0, 10),
      courseId: '',
      batchId: '',
      teacherId: '',
      status: 'active',
      monthlyFee: '0',
      discount: '0',
      notes: '',
    });
    setFormOpen(true);
  }

  function openEditModal(r: StudentRow) {
    setEditingId(r.id);
    setFormErrors({});
    setForm({
      fullName: r.fullName,
      guardianName: r.guardianName,
      primaryPhone: r.primaryPhone,
      email: r.email,
      enrollmentDate: r.enrollmentDate,
      courseId: r.courseId || '',
      batchId: r.batchId || '',
      teacherId: r.teacherId || '',
      status: r.status,
      monthlyFee: String(r.monthlyFee),
      discount: String(r.discount),
      notes: r.notes,
    });
    setFormOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.fullName.trim()) errs.fullName = 'Full name is required.';
    if (!form.primaryPhone.trim()) errs.primaryPhone = 'Primary phone number is required.';
    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    try {
      const payload = {
        ...form,
        courseId: form.courseId || null,
        batchId: form.batchId || null,
        teacherId: form.teacherId || null,
        monthlyFee: Number(form.monthlyFee || 0),
        discount: Number(form.discount || 0),
      };
      if (editingId) {
        await api.put(`/api/students/${editingId}`, payload);
        pushToast({ title: 'Student Updated', variant: 'success' });
      } else {
        await api.post('/api/students', payload);
        pushToast({ title: 'Student Added', variant: 'success' });
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof ApiError ? err.message : 'Unable to save student.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive() {
    if (!archiveTarget) return;
    setArchiving(true);
    try {
      await api.put(`/api/students/${archiveTarget.id}`, { status: 'archived' });
      pushToast({
        title: 'Student Archived',
        message: 'Historical fee, payment, and attendance records remain intact.',
        variant: 'info',
      });
      setArchiveTarget(null);
      await load();
    } finally {
      setArchiving(false);
    }
  }

  async function handleCsvFile(file: File) {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      pushToast({ title: 'Invalid CSV', message: 'CSV must include a header row and data.', variant: 'error' });
      return;
    }
    const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
    const parsed = lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx] || '';
      });
      return obj;
    });
    const preview = await api.post<any>('/api/students/import/preview', { rows: parsed });
    setImportPreview(preview);
  }

  const columns: ColumnDef<StudentRow>[] = [
    {
      key: 'name',
      header: 'Student',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.fullName}</p>
          <p className="text-xs font-mono text-ink-muted">{r.studentCode}</p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact & Guardian',
      render: (r) => (
        <div className="text-xs">
          <p className="text-ink tabular-nums">{r.primaryPhone}</p>
          <p className="text-ink-muted">{r.guardianName || r.email || '—'}</p>
        </div>
      ),
    },
    {
      key: 'course',
      header: 'Course & Batch',
      render: (r) => (
        <div className="text-xs">
          <p className="text-ink">{r.courseName}</p>
          <p className="text-ink-muted">{r.batchName}</p>
        </div>
      ),
    },
    {
      key: 'fee',
      header: 'Monthly Fee',
      align: 'right',
      render: (r) => <span className="text-sm font-medium tabular-nums">{formatMoney(r.monthlyFee - r.discount)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  const actions: RowAction<StudentRow>[] = [
    { label: 'View Profile', onClick: (r) => openProfile(r.id) },
    { label: 'Edit Student', onClick: (r) => openEditModal(r) },
    {
      label: 'Archive Student',
      danger: true,
      hidden: (r) => r.status === 'archived',
      onClick: (r) => setArchiveTarget(r),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Students"
        subtitle="Manage active enrollments, academic assignments, and student profiles."
        breadcrumbs={['Operations', 'Students']}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Import CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadCsv(
                  `${tenant?.slug || 'academy'}-students.csv`,
                  ['Student ID', 'Full Name', 'Guardian', 'Phone', 'Email', 'Course', 'Batch', 'Status', 'Fee'],
                  students.map((s) => [
                    s.studentCode,
                    s.fullName,
                    s.guardianName,
                    s.primaryPhone,
                    s.email,
                    s.courseName,
                    s.batchName,
                    s.status,
                    s.monthlyFee,
                  ])
                )
              }
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </Button>
            <Button onClick={openNewModal}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Student
            </Button>
          </div>
        }
      />

      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, ID, phone, guardian…"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            aria-label="Filter by course"
            className="sm:w-48"
          >
            <option value="all">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="sm:w-40"
          >
            <option value="">Active & Current</option>
            <option value="active">Active Only</option>
            <option value="on_hold">On Hold</option>
            <option value="completed">Completed</option>
            <option value="withdrawn">Withdrawn</option>
            <option value="archived">Archived</option>
          </Select>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={students}
        actions={actions}
        loading={loading}
        onRowClick={(r) => openProfile(r.id)}
        emptyIcon={GraduationCap}
        emptyTitle="No student records yet"
        emptyDescription="Add your first student or import a CSV roster to get started."
        emptyAction={
          <Button onClick={openNewModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add First Student
          </Button>
        }
      />

      {/* Add / Edit Student Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'Edit Student Record' : 'Add New Student'}
        size="lg"
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Full Name" error={formErrors.fullName} required>
              <Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </FormField>
            <FormField label="Guardian Name">
              <Input value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: e.target.value })} />
            </FormField>
            <FormField label="Primary Phone" error={formErrors.primaryPhone} required>
              <Input value={form.primaryPhone} onChange={(e) => setForm({ ...form, primaryPhone: e.target.value })} />
            </FormField>
            <FormField label="Email">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>
            <FormField label="Course">
              <Select
                value={form.courseId}
                onChange={(e) => {
                  const c = courses.find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    courseId: e.target.value,
                    monthlyFee: c && form.monthlyFee === '0' ? String(c.feeAmount) : form.monthlyFee,
                  });
                }}
              >
                <option value="">Unassigned</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Batch">
              <Select value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })}>
                <option value="">Unassigned</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Teacher">
              <Select value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
                <option value="">Unassigned</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">Active</option>
                <option value="on_hold">On Hold</option>
                <option value="completed">Completed</option>
                <option value="withdrawn">Withdrawn</option>
              </Select>
            </FormField>
            <FormField label="Monthly Fee">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.monthlyFee}
                onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })}
              />
            </FormField>
            <FormField label="Discount">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.discount}
                onChange={(e) => setForm({ ...form, discount: e.target.value })}
              />
            </FormField>
          </div>
          <FormField label="Internal Notes">
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editingId ? 'Save Changes' : 'Create Student'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Archive Confirm */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchive}
        loading={archiving}
        title="Archive Student Record"
        message={`Archive ${archiveTarget?.fullName}? Historical attendance, fee assignments, and payment receipts will remain preserved.`}
        confirmLabel="Archive Student"
      />

      {/* Student Profile Drawer with 7 Tabs */}
      <Drawer
        open={Boolean(profileDetail)}
        onClose={() => setProfileDetail(null)}
        title={profileDetail ? `${profileDetail.student.fullName} (${profileDetail.student.studentCode})` : ''}
        subtitle={profileDetail ? `${profileDetail.student.courseName || 'No course'} · ${profileDetail.student.batchName || 'No batch'}` : ''}
      >
        {profileDetail && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1 p-1 rounded-[var(--radius-md)] bg-surface-subtle">
              {(
                [
                  ['overview', 'Overview'],
                  ['academic', 'Academic'],
                  ['attendance', 'Attendance'],
                  ['fees', 'Fees'],
                  ['payments', 'Payments'],
                  ['history', 'History'],
                  ['notes', 'Notes'],
                ] as Array<[ProfileTab, string]>
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setProfileTab(tabKey)}
                  className={`px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 ${
                    profileTab === tabKey ? 'bg-surface text-ink shadow-[var(--shadow-xs)]' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {profileTab === 'overview' && (
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Status</span>
                  <StatusBadge status={profileDetail.student.status} />
                </div>
                <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Guardian</span>
                  <span className="text-ink font-medium">{profileDetail.student.guardianName || '—'}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Phone</span>
                  <span className="text-ink tabular-nums">{profileDetail.student.primaryPhone}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Email</span>
                  <span className="text-ink">{profileDetail.student.email || '—'}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Enrollment Date</span>
                  <span className="text-ink tabular-nums">{profileDetail.student.enrollmentDate}</span>
                </div>
                {profileDetail.admission && (
                  <div className="flex items-center justify-between py-2 border-b border-border-hairline">
                    <span className="text-ink-muted">Original Admission</span>
                    <span className="font-mono text-xs text-ink">
                      {profileDetail.admission.application_code} ({profileDetail.admission.source})
                    </span>
                  </div>
                )}
              </div>
            )}

            {profileTab === 'academic' && (
              <div className="space-y-3 text-sm">
                <div className="flex justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Course</span>
                  <span className="font-medium text-ink">{profileDetail.student.courseName || 'Unassigned'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Batch</span>
                  <span className="font-medium text-ink">{profileDetail.student.batchName || 'Unassigned'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Teacher</span>
                  <span className="font-medium text-ink">{profileDetail.student.teacherName || 'Unassigned'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-border-hairline">
                  <span className="text-ink-muted">Monthly Fee / Discount</span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(profileDetail.student.monthlyFee)} (−{formatMoney(profileDetail.student.discount)})
                  </span>
                </div>
              </div>
            )}

            {profileTab === 'attendance' && (
              <div className="divide-y divide-border-hairline border border-border-hairline rounded-[var(--radius-md)]">
                {profileDetail.attendance.length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">No attendance records yet.</p>
                ) : (
                  profileDetail.attendance.map((a) => (
                    <div key={a.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-medium text-ink tabular-nums">{a.session_date}</p>
                        <p className="text-ink-muted">{a.batch_name}</p>
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                  ))
                )}
              </div>
            )}

            {profileTab === 'fees' && (
              <div className="divide-y divide-border-hairline border border-border-hairline rounded-[var(--radius-md)]">
                {profileDetail.fees.length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">No fee assignments yet.</p>
                ) : (
                  profileDetail.fees.map((f) => (
                    <div key={f.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-medium text-ink">{f.title} · {f.fee_period}</p>
                        <p className="text-ink-muted tabular-nums">Due {f.due_date}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold tabular-nums">{formatMoney(f.amount - f.discount)}</p>
                        <StatusBadge status={f.status} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {profileTab === 'payments' && (
              <div className="divide-y divide-border-hairline border border-border-hairline rounded-[var(--radius-md)]">
                {profileDetail.payments.length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">No payments recorded yet.</p>
                ) : (
                  profileDetail.payments.map((p) => (
                    <div key={p.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-mono font-medium text-ink">{p.receipt_number}</p>
                        <p className="text-ink-muted tabular-nums">{p.payment_date} · {p.payment_method.replace(/_/g, ' ')}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold tabular-nums">{formatMoney(p.amount)}</p>
                        <StatusBadge status={p.status} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {profileTab === 'history' && (
              <div className="divide-y divide-border-hairline border border-border-hairline rounded-[var(--radius-md)]">
                {profileDetail.history.length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">No audit history for this student.</p>
                ) : (
                  profileDetail.history.map((h) => (
                    <div key={h.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-ink">{h.action.replace(/_/g, ' ')}</span>
                      <span className="text-ink-muted tabular-nums">
                        {h.actor_name} · {h.created_at.slice(0, 10)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {profileTab === 'notes' && (
              <div className="space-y-3">
                <Textarea value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} />
                <Button
                  size="sm"
                  onClick={async () => {
                    await api.put(`/api/students/${profileDetail.student.id}`, { notes: notesDraft });
                    pushToast({ title: 'Notes Saved', variant: 'success' });
                    load();
                  }}
                >
                  Save Notes
                </Button>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* CSV Import Modal */}
      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setImportPreview(null);
        }}
        title="Import Students from CSV"
        subtitle="Preview, validate fields, and detect duplicates before importing."
        size="lg"
      >
        <div className="space-y-4">
          <FormField
            label="Select CSV File"
            hint="Expected columns: fullName, guardianName, phone, email, course, batch, enrollmentDate, fee"
          >
            <Input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleCsvFile(file);
              }}
            />
          </FormField>

          {importPreview && (
            <div className="space-y-3">
              <div className="flex items-center gap-4 text-xs">
                <span>Total Rows: <strong>{importPreview.totalRows}</strong></span>
                <span className="text-success">Valid: <strong>{importPreview.validCount}</strong></span>
                <span className="text-danger">Errors/Duplicates: <strong>{importPreview.errorCount}</strong></span>
              </div>
              <div className="max-h-60 overflow-y-auto rounded-[var(--radius-md)] border border-border-hairline divide-y divide-border-hairline text-xs">
                {importPreview.preview.map((row) => (
                  <div key={row.rowIndex} className="px-3 py-2 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-ink">
                        #{row.rowIndex} {row.fullName || '(Missing name)'}
                      </p>
                      <p className="text-ink-muted">{row.phone || '(Missing phone)'}</p>
                    </div>
                    {row.valid ? (
                      <StatusBadge status="active" label="Ready" />
                    ) : (
                      <span className="text-danger">{row.errors.join(', ')}</span>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button
                  loading={importing}
                  disabled={importPreview.validCount === 0}
                  onClick={async () => {
                    setImporting(true);
                    try {
                      const res = await api.post<{ importedCount: number }>('/api/students/import/confirm', {
                        rows: importPreview.preview,
                      });
                      pushToast({
                        title: 'Import Complete',
                        message: `Imported ${res.importedCount} student records.`,
                        variant: 'success',
                      });
                      setImportOpen(false);
                      setImportPreview(null);
                      load();
                    } finally {
                      setImporting(false);
                    }
                  }}
                >
                  Confirm Import ({importPreview.validCount})
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
