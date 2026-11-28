import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Layers, Plus, Users } from 'lucide-react';
import { DataTable, type ColumnDef, type RowAction } from '../../components/ui/DataTable';
import { Drawer, Modal } from '../../components/ui/Modal';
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
import { api, ApiError } from '../../services/api';

// =========================================================================
// TEACHERS PAGE
// =========================================================================

export function TeachersPage() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    subjects: '',
    availability: '',
    salaryArrangement: '',
    status: 'active',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<any[]>(`/api/teachers?status=${encodeURIComponent(statusFilter)}`);
      setRows(res);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.fullName.trim() || !form.phone.trim()) {
      pushToast({ title: 'Validation Error', message: 'Name and phone are required.', variant: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.put(`/api/teachers/${editing.id}`, form);
        pushToast({ title: 'Teacher Updated', variant: 'success' });
      } else {
        await api.post('/api/teachers', form);
        pushToast({ title: 'Teacher Added', variant: 'success' });
      }
      setOpen(false);
      load();
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const columns: ColumnDef<any>[] = [
    {
      key: 'name',
      header: 'Teacher',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.fullName}</p>
          <p className="text-xs font-mono text-ink-muted">{r.teacherCode}</p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (r) => (
        <div className="text-xs">
          <p className="tabular-nums">{r.phone}</p>
          <p className="text-ink-muted">{r.email || '—'}</p>
        </div>
      ),
    },
    { key: 'subjects', header: 'Subjects', render: (r) => <span className="text-xs">{r.subjects || '—'}</span> },
    {
      key: 'load',
      header: 'Batches / Students',
      align: 'right',
      render: (r) => <span className="text-xs tabular-nums">{r.batchCount} batches · {r.studentCount} stu</span>,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const actions: RowAction<any>[] = [
    {
      label: 'Edit Teacher',
      onClick: (r) => {
        setEditing(r);
        setForm({
          fullName: r.fullName,
          phone: r.phone,
          email: r.email || '',
          subjects: r.subjects || '',
          availability: r.availability || '',
          salaryArrangement: r.salaryArrangement || '',
          status: r.status,
          notes: r.notes || '',
        });
        setOpen(true);
      },
    },
    {
      label: 'Archive Teacher',
      danger: true,
      hidden: (r) => r.status === 'archived',
      onClick: async (r) => {
        await api.put(`/api/teachers/${r.id}`, { status: 'archived' });
        pushToast({ title: 'Teacher Archived', variant: 'info' });
        load();
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Teachers"
        subtitle="Manage academy instructors, subjects, availability, and class assignments."
        breadcrumbs={['Operations', 'Teachers']}
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setForm({
                fullName: '',
                phone: '',
                email: '',
                subjects: '',
                availability: '',
                salaryArrangement: '',
                status: 'active',
                notes: '',
              });
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Teacher
          </Button>
        }
      />

      <div className="flex justify-end">
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-44">
          <option value="">Active & On Leave</option>
          <option value="active">Active</option>
          <option value="on_leave">On Leave</option>
          <option value="archived">Archived</option>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        actions={actions}
        loading={loading}
        emptyIcon={Users}
        emptyTitle="No teachers added yet"
        emptyDescription="Add instructors to assign them to courses, batches, and timetables."
      />

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit Teacher' : 'Add Teacher'} size="lg">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Full Name" required>
              <Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </FormField>
            <FormField label="Phone" required>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </FormField>
            <FormField label="Email">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>
            <FormField label="Subjects">
              <Input value={form.subjects} onChange={(e) => setForm({ ...form, subjects: e.target.value })} />
            </FormField>
            <FormField label="Availability">
              <Input
                value={form.availability}
                onChange={(e) => setForm({ ...form, availability: e.target.value })}
                placeholder="e.g. Mon–Fri 16:00–20:00"
              />
            </FormField>
            <FormField label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">Active</option>
                <option value="on_leave">On Leave</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Notes">
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Teacher
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// =========================================================================
// COURSES PAGE
// =========================================================================

export function CoursesPage() {
  const { tenant } = useAuth();
  const { pushToast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    category: 'General',
    duration: '',
    feeAmount: '0',
    feeType: 'monthly',
    assignedTeacherId: '',
    description: '',
    status: 'active',
  });

  const currency = tenant?.currency || 'USD';
  const formatMoney = (v: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(v);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, t] = await Promise.all([api.get<any[]>('/api/courses'), api.get<any[]>('/api/teachers')]);
      setRows(c);
      setTeachers(t);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || (!editing && !form.code.trim())) {
      pushToast({ title: 'Validation Error', message: 'Course code and name are required.', variant: 'error' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        feeAmount: Number(form.feeAmount || 0),
        assignedTeacherId: form.assignedTeacherId || null,
      };
      if (editing) {
        await api.put(`/api/courses/${editing.id}`, payload);
        pushToast({ title: 'Course Updated', variant: 'success' });
      } else {
        await api.post('/api/courses', payload);
        pushToast({ title: 'Course Created', variant: 'success' });
      }
      setOpen(false);
      load();
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const columns: ColumnDef<any>[] = [
    {
      key: 'course',
      header: 'Course',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.name}</p>
          <p className="text-xs font-mono text-ink-muted">{r.code}</p>
        </div>
      ),
    },
    { key: 'category', header: 'Category', render: (r) => <span className="text-xs">{r.category}</span> },
    { key: 'teacher', header: 'Lead Teacher', render: (r) => <span className="text-xs">{r.teacherName}</span> },
    {
      key: 'fee',
      header: 'Tuition',
      align: 'right',
      render: (r) => (
        <span className="text-xs font-medium tabular-nums">
          {formatMoney(r.feeAmount)} / {r.feeType.replace(/_/g, ' ')}
        </span>
      ),
    },
    { key: 'students', header: 'Active Students', align: 'right', render: (r) => <span className="tabular-nums">{r.studentCount}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const actions: RowAction<any>[] = [
    {
      label: 'Edit Course',
      onClick: (r) => {
        setEditing(r);
        setForm({
          code: r.code,
          name: r.name,
          category: r.category,
          duration: r.duration,
          feeAmount: String(r.feeAmount),
          feeType: r.feeType,
          assignedTeacherId: r.assignedTeacherId || '',
          description: r.description || '',
          status: r.status,
        });
        setOpen(true);
      },
    },
    {
      label: 'Archive Course',
      danger: true,
      onClick: async (r) => {
        await api.put(`/api/courses/${r.id}`, { status: 'archived' });
        pushToast({ title: 'Course Archived', variant: 'info' });
        load();
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Courses"
        subtitle="Create courses across any educational discipline with flexible fee plans."
        breadcrumbs={['Operations', 'Courses']}
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setForm({
                code: '',
                name: '',
                category: 'General',
                duration: '',
                feeAmount: '0',
                feeType: 'monthly',
                assignedTeacherId: '',
                description: '',
                status: 'active',
              });
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Course
          </Button>
        }
      />

      <DataTable
        columns={columns}
        rows={rows}
        actions={actions}
        loading={loading}
        emptyIcon={BookOpen}
        emptyTitle="No courses created yet"
        emptyDescription="Add your first course to organize batches, enrollments, and fee structures."
      />

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit Course' : 'Create Course'} size="lg">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Course Code" required>
              <Input
                value={form.code}
                disabled={Boolean(editing)}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="e.g. QRN-101"
              />
            </FormField>
            <FormField label="Course Name" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </FormField>
            <FormField label="Category">
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            </FormField>
            <FormField label="Duration">
              <Input
                value={form.duration}
                onChange={(e) => setForm({ ...form, duration: e.target.value })}
                placeholder="e.g. 6 Months"
              />
            </FormField>
            <FormField label="Course Fee">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.feeAmount}
                onChange={(e) => setForm({ ...form, feeAmount: e.target.value })}
              />
            </FormField>
            <FormField label="Fee Type">
              <Select value={form.feeType} onChange={(e) => setForm({ ...form, feeType: e.target.value })}>
                <option value="monthly">Monthly</option>
                <option value="one_time">One-time</option>
                <option value="per_course">Per Course</option>
                <option value="custom">Custom</option>
              </Select>
            </FormField>
            <FormField label="Assigned Teacher">
              <Select
                value={form.assignedTeacherId}
                onChange={(e) => setForm({ ...form, assignedTeacherId: e.target.value })}
              >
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
                <option value="inactive">Inactive</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Description">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Course
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// =========================================================================
// CLASSES & BATCHES PAGE (WITH CONFLICT WARNING)
// =========================================================================

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function BatchesPage() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflictWarning, setConflictWarning] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    courseId: '',
    teacherId: '',
    daysOfWeek: ['Monday', 'Wednesday'] as string[],
    startTime: '17:00',
    endTime: '18:00',
    capacity: '15',
    notes: '',
  });

  // Roster drawer
  const [rosterBatch, setRosterBatch] = useState<any | null>(null);
  const [rosterStudents, setRosterStudents] = useState<any[]>([]);
  const [enrollStudentId, setEnrollStudentId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, c, t, s] = await Promise.all([
        api.get<any[]>('/api/batches'),
        api.get<any[]>('/api/courses'),
        api.get<any[]>('/api/teachers'),
        api.get<{ items: any[] }>('/api/students?limit=100'),
      ]);
      setRows(b);
      setCourses(c);
      setTeachers(t);
      setStudentsList(s.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function submitBatch(confirmConflict = false) {
    setSaving(true);
    try {
      const payload = {
        ...form,
        capacity: form.capacity ? Number(form.capacity) : null,
        teacherId: form.teacherId || null,
        confirmConflict,
      };
      if (editing) {
        await api.put(`/api/batches/${editing.id}`, payload);
        pushToast({ title: 'Batch Updated', variant: 'success' });
      } else {
        await api.post('/api/batches', payload);
        pushToast({ title: 'Batch Created', variant: 'success' });
      }
      setConflictWarning(null);
      setOpen(false);
      load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
        setConflictWarning(err.message);
      } else {
        pushToast({
          title: 'Save failed',
          message: err instanceof ApiError ? err.message : 'Unable to save batch.',
          variant: 'error',
        });
      }
    } finally {
      setSaving(false);
    }
  }

  async function openRoster(batch: any) {
    setRosterBatch(batch);
    const list = await api.get<any[]>(`/api/batches/${batch.id}/students`);
    setRosterStudents(list);
  }

  const columns: ColumnDef<any>[] = [
    {
      key: 'name',
      header: 'Batch Name',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.name}</p>
          <p className="text-xs text-ink-muted">{r.courseName}</p>
        </div>
      ),
    },
    { key: 'teacher', header: 'Teacher', render: (r) => <span className="text-xs">{r.teacherName}</span> },
    {
      key: 'schedule',
      header: 'Schedule',
      render: (r) => (
        <div className="text-xs">
          <p className="text-ink">{r.daysOfWeek.map((d: string) => d.slice(0, 3)).join(', ')}</p>
          <p className="font-mono text-ink-muted tabular-nums">
            {r.startTime}–{r.endTime}
          </p>
        </div>
      ),
    },
    {
      key: 'enrolled',
      header: 'Students',
      align: 'right',
      render: (r) => (
        <span className="text-xs tabular-nums">
          {r.enrolledCount}
          {r.capacity ? ` / ${r.capacity}` : ''}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const actions: RowAction<any>[] = [
    { label: 'Manage Roster', onClick: (r) => openRoster(r) },
    {
      label: 'Edit Batch',
      onClick: (r) => {
        setEditing(r);
        setConflictWarning(null);
        setForm({
          name: r.name,
          courseId: r.courseId,
          teacherId: r.teacherId || '',
          daysOfWeek: r.daysOfWeek,
          startTime: r.startTime,
          endTime: r.endTime,
          capacity: r.capacity ? String(r.capacity) : '',
          notes: r.notes || '',
        });
        setOpen(true);
      },
    },
    {
      label: 'Archive Batch',
      danger: true,
      onClick: async (r) => {
        await api.put(`/api/batches/${r.id}`, { status: 'archived' });
        pushToast({ title: 'Batch Archived', variant: 'info' });
        load();
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Classes & Batches"
        subtitle="Organize student cohorts, assign instructors, and prevent teacher scheduling conflicts."
        breadcrumbs={['Operations', 'Classes & Batches']}
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setConflictWarning(null);
              setForm({
                name: '',
                courseId: courses[0]?.id || '',
                teacherId: '',
                daysOfWeek: ['Monday', 'Wednesday'],
                startTime: '17:00',
                endTime: '18:00',
                capacity: '15',
                notes: '',
              });
              setOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create Batch
          </Button>
        }
      />

      <DataTable
        columns={columns}
        rows={rows}
        actions={actions}
        loading={loading}
        onRowClick={(r) => openRoster(r)}
        emptyIcon={Layers}
        emptyTitle="No batches created yet"
        emptyDescription="Create a class batch to assign students, schedule timings, and take attendance."
      />

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit Batch' : 'Create Batch'} size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitBatch(false);
          }}
          className="space-y-4"
        >
          {conflictWarning && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-warning/40 bg-warning-soft p-3 text-xs text-warning space-y-2"
            >
              <p className="font-semibold">Schedule Conflict Detected</p>
              <p>{conflictWarning}</p>
              <Button size="sm" variant="secondary" onClick={() => submitBatch(true)}>
                Confirm & Override Conflict
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Batch Name" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </FormField>
            <FormField label="Course" required>
              <Select value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
                <option value="">Select course…</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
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
            <FormField label="Capacity">
              <Input
                type="number"
                min="1"
                value={form.capacity}
                onChange={(e) => setForm({ ...form, capacity: e.target.value })}
              />
            </FormField>
            <FormField label="Start Time" required>
              <Input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
              />
            </FormField>
            <FormField label="End Time" required>
              <Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </FormField>
          </div>

          <FormField label="Days of Week" required>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const selected = form.daysOfWeek.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        daysOfWeek: selected
                          ? form.daysOfWeek.filter((d) => d !== day)
                          : [...form.daysOfWeek, day],
                      })
                    }
                    className={`px-3 py-1.5 rounded-[var(--radius-md)] text-xs font-medium border transition-colors duration-150 ${
                      selected
                        ? 'bg-brand text-brand-fg border-transparent'
                        : 'bg-surface text-ink-secondary border-border-hairline hover:bg-surface-subtle'
                    }`}
                  >
                    {day.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </FormField>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Batch
            </Button>
          </div>
        </form>
      </Modal>

      <Drawer
        open={Boolean(rosterBatch)}
        onClose={() => setRosterBatch(null)}
        title={rosterBatch ? `${rosterBatch.name} — Roster` : ''}
        subtitle={rosterBatch ? `${rosterBatch.courseName} · ${rosterBatch.teacherName}` : ''}
      >
        {rosterBatch && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Select value={enrollStudentId} onChange={(e) => setEnrollStudentId(e.target.value)}>
                <option value="">Select student to enroll…</option>
                {studentsList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.studentCode})
                  </option>
                ))}
              </Select>
              <Button
                disabled={!enrollStudentId}
                onClick={async () => {
                  await api.post(`/api/batches/${rosterBatch.id}/enroll`, { studentId: enrollStudentId });
                  setEnrollStudentId('');
                  const list = await api.get<any[]>(`/api/batches/${rosterBatch.id}/students`);
                  setRosterStudents(list);
                  load();
                  pushToast({ title: 'Student Enrolled in Batch', variant: 'success' });
                }}
              >
                Enroll
              </Button>
            </div>

            <div className="rounded-[var(--radius-md)] border border-border-hairline divide-y divide-border-hairline">
              {rosterStudents.length === 0 ? (
                <p className="p-4 text-xs text-ink-muted">No students enrolled in this batch yet.</p>
              ) : (
                rosterStudents.map((st) => (
                  <div key={st.id} className="px-3 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-medium text-ink">{st.fullName}</p>
                      <p className="font-mono text-ink-muted">{st.student_code}</p>
                    </div>
                    <StatusBadge status={st.status} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
