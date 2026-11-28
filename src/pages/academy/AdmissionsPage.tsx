import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, UserCheck, UserPlus } from 'lucide-react';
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
import { api, ApiError } from '../../services/api';

interface AdmissionRow {
  id: string;
  applicationCode: string;
  applicantName: string;
  guardianName: string;
  phone: string;
  email: string;
  dobOrAge: string;
  gender: string;
  courseId: string | null;
  courseName: string;
  preferredTiming: string;
  learningPreference: string;
  message: string;
  source: string;
  applicationDate: string;
  status: string;
  followUpDate: string | null;
  internalRemarks: string;
  convertedStudentId: string | null;
  statusHistory: Array<{ status: string; at: string; by: string }>;
}

const ADMISSION_STATUSES = [
  'all',
  'new',
  'contacted',
  'follow_up',
  'trial_scheduled',
  'trial_completed',
  'approved',
  'enrolled',
  'rejected',
  'cancelled',
];

export function AdmissionsPage() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<AdmissionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [courses, setCourses] = useState<Array<{ id: string; name: string; feeAmount: number }>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string; courseId: string }>>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; fullName: string }>>([]);

  // Create Admission Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newAdm, setNewAdm] = useState({
    applicantName: '',
    guardianName: '',
    phone: '',
    email: '',
    dobOrAge: '',
    courseId: '',
    preferredTiming: '',
    learningPreference: 'online',
    source: 'manual',
    message: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Detail Drawer
  const [selected, setSelected] = useState<AdmissionRow | null>(null);
  const [savingDetail, setSavingDetail] = useState(false);

  // Convert Modal
  const [convertTarget, setConvertTarget] = useState<AdmissionRow | null>(null);
  const [convertForm, setConvertForm] = useState({ courseId: '', batchId: '', teacherId: '', monthlyFee: '0' });
  const [converting, setConverting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [admRes, cRes, bRes, tRes] = await Promise.all([
        api.get<{ items: AdmissionRow[] }>(
          `/api/admissions?status=${encodeURIComponent(statusFilter)}&search=${encodeURIComponent(search)}`
        ),
        api.get<Array<{ id: string; name: string; feeAmount: number }>>('/api/courses'),
        api.get<Array<{ id: string; name: string; courseId: string }>>('/api/batches'),
        api.get<Array<{ id: string; fullName: string }>>('/api/teachers'),
      ]);
      setRows(admRes.items);
      setCourses(cRes);
      setBatches(bRes);
      setTeachers(tRes);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!newAdm.applicantName.trim()) errs.applicantName = 'Applicant name is required.';
    if (!newAdm.phone.trim()) errs.phone = 'Phone number is required.';
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setCreating(true);
    try {
      await api.post('/api/admissions', newAdm);
      setCreateOpen(false);
      setNewAdm({
        applicantName: '',
        guardianName: '',
        phone: '',
        email: '',
        dobOrAge: '',
        courseId: '',
        preferredTiming: '',
        learningPreference: 'online',
        source: 'manual',
        message: '',
      });
      pushToast({ title: 'Admission Created', variant: 'success' });
      await load();
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof ApiError ? err.message : 'Unable to save admission.',
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveDetail(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSavingDetail(true);
    try {
      await api.patch(`/api/admissions/${selected.id}`, selected);
      pushToast({ title: 'Admission Updated', variant: 'success' });
      setSelected(null);
      await load();
    } catch (err) {
      pushToast({
        title: 'Update failed',
        message: err instanceof ApiError ? err.message : 'Try again.',
        variant: 'error',
      });
    } finally {
      setSavingDetail(false);
    }
  }

  async function handleConvert(e: React.FormEvent) {
    e.preventDefault();
    if (!convertTarget) return;
    setConverting(true);
    try {
      const res = await api.post<{ studentCode: string }>(`/api/admissions/${convertTarget.id}/convert`, {
        courseId: convertForm.courseId || null,
        batchId: convertForm.batchId || null,
        teacherId: convertForm.teacherId || null,
        monthlyFee: Number(convertForm.monthlyFee || 0),
      });
      pushToast({
        title: 'Converted to Student',
        message: `Created student record ${res.studentCode} while preserving original admission.`,
        variant: 'success',
      });
      setConvertTarget(null);
      setSelected(null);
      await load();
    } catch (err) {
      pushToast({
        title: 'Conversion blocked',
        message: err instanceof ApiError ? err.message : 'Unable to convert.',
        variant: 'error',
      });
    } finally {
      setConverting(false);
    }
  }

  const columns: ColumnDef<AdmissionRow>[] = [
    {
      key: 'applicant',
      header: 'Applicant',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.applicantName}</p>
          <p className="text-xs text-ink-muted font-mono">{r.applicationCode}</p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Phone / Guardian',
      render: (r) => (
        <div className="text-xs">
          <p className="text-ink tabular-nums">{r.phone}</p>
          <p className="text-ink-muted">{r.guardianName || r.email || '—'}</p>
        </div>
      ),
    },
    {
      key: 'course',
      header: 'Course Interest',
      render: (r) => <span className="text-xs text-ink-secondary">{r.courseName}</span>,
    },
    {
      key: 'date',
      header: 'Applied',
      render: (r) => <span className="text-xs text-ink-muted tabular-nums">{r.applicationDate}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  const actions: RowAction<AdmissionRow>[] = [
    { label: 'View / Update Status', onClick: (r) => setSelected({ ...r }) },
    {
      label: 'Convert to Student',
      hidden: (r) => Boolean(r.convertedStudentId) || r.status === 'enrolled',
      onClick: (r) => {
        const matchedCourse = courses.find((c) => c.id === r.courseId);
        setConvertForm({
          courseId: r.courseId || '',
          batchId: '',
          teacherId: '',
          monthlyFee: String(matchedCourse?.feeAmount ?? 0),
        });
        setConvertTarget(r);
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admissions"
        subtitle="Track inquiries, trial lessons, follow-ups, and safely convert approved applicants into students."
        breadcrumbs={['Operations', 'Admissions']}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Application
          </Button>
        }
      />

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search applicant, code, or phone…"
            className="pl-9"
          />
        </div>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter admissions by status"
          className="sm:w-52"
        >
          {ADMISSION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === 'all' ? 'All Statuses' : s.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
            </option>
          ))}
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        actions={actions}
        loading={loading}
        onRowClick={(r) => setSelected({ ...r })}
        emptyIcon={UserPlus}
        emptyTitle="No admission applications yet"
        emptyDescription="Create an inquiry manually or connect your external website admissions API in Settings."
        emptyAction={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create First Application
          </Button>
        }
      />

      {/* New Admission Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Admission Application"
        size="lg"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Applicant Name" error={errors.applicantName} required>
              <Input
                value={newAdm.applicantName}
                onChange={(e) => setNewAdm({ ...newAdm, applicantName: e.target.value })}
              />
            </FormField>
            <FormField label="Guardian Name">
              <Input
                value={newAdm.guardianName}
                onChange={(e) => setNewAdm({ ...newAdm, guardianName: e.target.value })}
              />
            </FormField>
            <FormField label="Phone Number" error={errors.phone} required>
              <Input value={newAdm.phone} onChange={(e) => setNewAdm({ ...newAdm, phone: e.target.value })} />
            </FormField>
            <FormField label="Email">
              <Input
                type="email"
                value={newAdm.email}
                onChange={(e) => setNewAdm({ ...newAdm, email: e.target.value })}
              />
            </FormField>
            <FormField label="Interested Course">
              <Select
                value={newAdm.courseId}
                onChange={(e) => setNewAdm({ ...newAdm, courseId: e.target.value })}
              >
                <option value="">Select course…</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Preferred Timing">
              <Input
                value={newAdm.preferredTiming}
                onChange={(e) => setNewAdm({ ...newAdm, preferredTiming: e.target.value })}
                placeholder="e.g. Weekdays 5 PM"
              />
            </FormField>
          </div>
          <FormField label="Applicant Message / Notes">
            <Textarea
              value={newAdm.message}
              onChange={(e) => setNewAdm({ ...newAdm, message: e.target.value })}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Save Application
            </Button>
          </div>
        </form>
      </Modal>

      {/* View / Edit Drawer */}
      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.applicantName} (${selected.applicationCode})` : ''}
        subtitle={selected ? `Source: ${selected.source} · Applied ${selected.applicationDate}` : ''}
      >
        {selected && (
          <form onSubmit={handleSaveDetail} className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle p-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted">Current Status:</span>
                <StatusBadge status={selected.status} />
              </div>
              {!selected.convertedStudentId && selected.status !== 'enrolled' && (
                <Button
                  size="sm"
                  onClick={() => {
                    const matchedCourse = courses.find((c) => c.id === selected.courseId);
                    setConvertForm({
                      courseId: selected.courseId || '',
                      batchId: '',
                      teacherId: '',
                      monthlyFee: String(matchedCourse?.feeAmount ?? 0),
                    });
                    setConvertTarget(selected);
                  }}
                >
                  <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Convert to Student
                </Button>
              )}
            </div>

            <FormField label="Admission Status">
              <Select
                value={selected.status}
                onChange={(e) => setSelected({ ...selected, status: e.target.value })}
              >
                {ADMISSION_STATUSES.filter((s) => s !== 'all').map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
                  </option>
                ))}
              </Select>
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Phone">
                <Input
                  value={selected.phone}
                  onChange={(e) => setSelected({ ...selected, phone: e.target.value })}
                />
              </FormField>
              <FormField label="Follow-Up Date">
                <Input
                  type="date"
                  value={selected.followUpDate || ''}
                  onChange={(e) => setSelected({ ...selected, followUpDate: e.target.value || null })}
                />
              </FormField>
            </div>

            <FormField label="Internal Remarks">
              <Textarea
                value={selected.internalRemarks}
                onChange={(e) => setSelected({ ...selected, internalRemarks: e.target.value })}
              />
            </FormField>

            {selected.statusHistory?.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-ink-secondary mb-2">Status History</p>
                <div className="rounded-[var(--radius-md)] border border-border-hairline divide-y divide-border-hairline text-xs">
                  {selected.statusHistory.map((h, i) => (
                    <div key={i} className="px-3 py-2 flex items-center justify-between">
                      <span className="font-medium text-ink capitalize">{h.status.replace(/_/g, ' ')}</span>
                      <span className="text-ink-muted tabular-nums">
                        {h.by} · {String(h.at).slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setSelected(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingDetail}>
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Drawer>

      {/* Convert Approved Application Modal */}
      <Modal
        open={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title={`Convert ${convertTarget?.applicantName || ''} to Student`}
        subtitle="Preserves the original admission record and prevents duplicate student creation."
      >
        <form onSubmit={handleConvert} className="space-y-4">
          <FormField label="Assign Course">
            <Select
              value={convertForm.courseId}
              onChange={(e) => {
                const c = courses.find((x) => x.id === e.target.value);
                setConvertForm({
                  ...convertForm,
                  courseId: e.target.value,
                  monthlyFee: c ? String(c.feeAmount) : convertForm.monthlyFee,
                });
              }}
            >
              <option value="">Select course…</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField label="Assign Batch">
            <Select
              value={convertForm.batchId}
              onChange={(e) => setConvertForm({ ...convertForm, batchId: e.target.value })}
            >
              <option value="">Select batch…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Assign Teacher">
              <Select
                value={convertForm.teacherId}
                onChange={(e) => setConvertForm({ ...convertForm, teacherId: e.target.value })}
              >
                <option value="">Auto from course / unassigned</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label="Monthly Fee">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={convertForm.monthlyFee}
                onChange={(e) => setConvertForm({ ...convertForm, monthlyFee: e.target.value })}
              />
            </FormField>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setConvertTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={converting}>
              Confirm Enrollment
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
