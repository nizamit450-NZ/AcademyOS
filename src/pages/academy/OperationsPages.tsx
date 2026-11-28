import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarDays,
  CheckCheck,
  CheckSquare,
  CreditCard,
  Megaphone,
  Plus,
  Printer,
  Receipt,
} from 'lucide-react';
import { DataTable, type ColumnDef, type RowAction } from '../../components/ui/DataTable';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import {
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  Textarea,
} from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError } from '../../services/api';

// =========================================================================
// ATTENDANCE PAGE
// =========================================================================

export function AttendancePage() {
  const { pushToast } = useToast();
  const [batches, setBatches] = useState<any[]>([]);
  const [batchId, setBatchId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [sessionState, setSessionState] = useState<{
    alreadyExists: boolean;
    notes: string;
    students: Array<{ studentId: string; studentCode: string; fullName: string; status: string; remarks: string }>;
  } | null>(null);
  const [recentSessions, setRecentSessions] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);

  const loadRoster = useCallback(async (bId: string, d: string) => {
    if (!bId) return;
    const res = await api.get<any>(`/api/attendance?batchId=${encodeURIComponent(bId)}&date=${encodeURIComponent(d)}`);
    setSessionState(res);
  }, []);

  const loadHistory = useCallback(async () => {
    const res = await api.get<{ sessions: any[] }>('/api/attendance');
    setRecentSessions(res.sessions || []);
  }, []);

  useEffect(() => {
    api.get<any[]>('/api/batches').then((b) => {
      setBatches(b);
      if (b[0]) {
        setBatchId(b[0].id);
        loadRoster(b[0].id, date);
      }
    });
    loadHistory();
  }, [loadHistory, loadRoster]);

  async function handleSave() {
    if (!sessionState || !batchId) return;
    setSaving(true);
    try {
      const res = await api.post<{ isUpdate: boolean }>('/api/attendance', {
        batchId,
        date,
        notes: sessionState.notes,
        records: sessionState.students.map((s) => ({
          studentId: s.studentId,
          status: s.status,
          remarks: s.remarks,
        })),
      });
      pushToast({
        title: res.isUpdate ? 'Attendance Updated' : 'Attendance Saved',
        message: res.isUpdate ? 'Historical edit logged in Audit History.' : `Saved for ${date}.`,
        variant: 'success',
      });
      await loadRoster(batchId, date);
      await loadHistory();
    } catch (err) {
      pushToast({ title: 'Save failed', message: err instanceof ApiError ? err.message : 'Error', variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle="Mark daily batch attendance. Existing dates load saved records instead of creating duplicates."
        breadcrumbs={['Operations', 'Attendance']}
      />

      <Card>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-border-hairline">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 max-w-xl">
            <FormField label="Class / Batch">
              <Select
                value={batchId}
                onChange={(e) => {
                  setBatchId(e.target.value);
                  loadRoster(e.target.value, date);
                }}
              >
                <option value="">Select batch…</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Session Date">
              <Input
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (batchId) loadRoster(batchId, e.target.value);
                }}
              />
            </FormField>
          </div>

          {sessionState && sessionState.students.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setSessionState({
                    ...sessionState,
                    students: sessionState.students.map((s) => ({ ...s, status: 'present' })),
                  })
                }
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                Mark All Present
              </Button>
              <Button size="sm" loading={saving} onClick={handleSave}>
                {sessionState.alreadyExists ? 'Update Attendance' : 'Save Attendance'}
              </Button>
            </div>
          )}
        </div>

        {sessionState?.alreadyExists && (
          <div className="mt-3 rounded-[var(--radius-md)] bg-info-soft px-3 py-2 text-xs font-medium text-info">
            Loaded saved attendance for {date}. Saving changes will record an audit log entry.
          </div>
        )}

        {!sessionState || sessionState.students.length === 0 ? (
          <div className="py-8">
            <EmptyState
              icon={CheckSquare}
              title="No students enrolled in this batch"
              description="Enroll students into the batch first to record attendance."
            />
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="divide-y divide-border-hairline rounded-[var(--radius-md)] border border-border-hairline">
              {sessionState.students.map((stu, idx) => (
                <div
                  key={stu.studentId}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-medium text-ink">{stu.fullName}</p>
                    <p className="text-xs font-mono text-ink-muted">{stu.studentCode}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['present', 'absent', 'late', 'excused'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          const next = [...sessionState.students];
                          next[idx] = { ...next[idx], status: st };
                          setSessionState({ ...sessionState, students: next });
                        }}
                        className={`px-3 py-1.5 rounded-[var(--radius-md)] text-xs font-medium border capitalize transition-colors duration-150 ${
                          stu.status === st
                            ? 'bg-brand text-brand-fg border-transparent'
                            : 'bg-surface text-ink-secondary border-border-hairline hover:bg-surface-subtle'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <FormField label="Session Notes">
              <Input
                value={sessionState.notes}
                onChange={(e) => setSessionState({ ...sessionState, notes: e.target.value })}
                placeholder="Optional lesson or revision notes"
              />
            </FormField>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-ink mb-3">Recent Attendance Sessions</h2>
        {recentSessions.length === 0 ? (
          <p className="text-xs text-ink-muted">No attendance sessions recorded yet.</p>
        ) : (
          <div className="divide-y divide-border-hairline text-xs">
            {recentSessions.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-ink">{s.batch_name}</p>
                  <p className="text-ink-muted tabular-nums">{s.session_date}</p>
                </div>
                <div className="flex items-center gap-3 tabular-nums text-ink-secondary">
                  <span>Present: {s.present_count}</span>
                  <span>Absent: {s.absent_count}</span>
                  <span>Late: {s.late_count}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// =========================================================================
// FEES & PAYMENTS PAGE
// =========================================================================

export function FeesPaymentsPage() {
  const { tenant } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'fees' | 'payments'>('fees');
  const [fees, setFees] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [students, setStudents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    studentId: '',
    title: 'Monthly Tuition',
    feePeriod: new Date().toISOString().slice(0, 7),
    amount: '',
    discount: '0',
    dueDate: new Date().toISOString().slice(0, 10),
  });

  const [payOpen, setPayOpen] = useState(false);
  const [payForm, setPayForm] = useState({
    studentId: '',
    feeAssignmentId: '',
    amount: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentMethod: 'cash',
    feePeriod: new Date().toISOString().slice(0, 7),
    referenceNumber: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const [receiptModal, setReceiptModal] = useState<any | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<any | null>(null);
  const [adjustReason, setAdjustReason] = useState('');

  const currency = tenant?.currency || 'USD';
  const formatMoney = (v: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(v);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [fRes, sRes] = await Promise.all([
        api.get<{ fees: any[]; payments: any[] }>('/api/fees'),
        api.get<{ items: any[] }>('/api/students?limit=100'),
      ]);
      setFees(fRes.fees);
      setPayments(fRes.payments);
      setStudents(sRes.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const totalCollected = payments.filter((p) => p.status === 'completed').reduce((a, b) => a + b.amount, 0);
  const totalOutstanding = fees
    .filter((f) => ['unpaid', 'partial', 'overdue'].includes(f.status))
    .reduce((a, b) => a + b.balance, 0);

  const feeColumns: ColumnDef<any>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.studentName}</p>
          <p className="text-xs font-mono text-ink-muted">{r.studentCode}</p>
        </div>
      ),
    },
    {
      key: 'title',
      header: 'Fee / Period',
      render: (r) => (
        <div className="text-xs">
          <p className="text-ink">{r.title}</p>
          <p className="text-ink-muted tabular-nums">{r.feePeriod} · Due {r.dueDate}</p>
        </div>
      ),
    },
    { key: 'net', header: 'Net Due', align: 'right', render: (r) => <span className="tabular-nums">{formatMoney(r.netDue)}</span> },
    { key: 'paid', header: 'Paid', align: 'right', render: (r) => <span className="tabular-nums">{formatMoney(r.paidAmount)}</span> },
    {
      key: 'balance',
      header: 'Balance',
      align: 'right',
      render: (r) => <span className="font-semibold tabular-nums">{formatMoney(r.balance)}</span>,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const feeActions: RowAction<any>[] = [
    {
      label: 'Record Payment',
      hidden: (r) => r.balance <= 0,
      onClick: (r) => {
        setPayForm({
          studentId: r.studentId,
          feeAssignmentId: r.id,
          amount: String(r.balance),
          paymentDate: new Date().toISOString().slice(0, 10),
          paymentMethod: 'cash',
          feePeriod: r.feePeriod,
          referenceNumber: '',
          notes: '',
        });
        setPayOpen(true);
      },
    },
  ];

  const paymentColumns: ColumnDef<any>[] = [
    {
      key: 'receipt',
      header: 'Receipt',
      render: (r) => <span className="font-mono text-xs font-semibold text-ink">{r.receiptNumber}</span>,
    },
    {
      key: 'student',
      header: 'Student',
      render: (r) => (
        <div>
          <p className="font-medium text-ink">{r.studentName}</p>
          <p className="text-xs text-ink-muted">{r.feePeriod}</p>
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      render: (r) => <span className="text-xs capitalize">{r.paymentMethod.replace(/_/g, ' ')}</span>,
    },
    { key: 'date', header: 'Date', render: (r) => <span className="text-xs tabular-nums">{r.paymentDate}</span> },
    { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold tabular-nums">{formatMoney(r.amount)}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const paymentActions: RowAction<any>[] = [
    { label: 'View / Print Receipt', onClick: (r) => setReceiptModal(r) },
    {
      label: 'Void Payment (Logged)',
      danger: true,
      hidden: (r) => r.status === 'voided',
      onClick: (r) => {
        setAdjustReason('');
        setAdjustTarget(r);
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fees & Payments"
        subtitle="Immutable payment ledger, accurate partial balance tracking, and authorized adjustment history."
        breadcrumbs={['Finance', 'Fees & Payments']}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setAssignOpen(true)}>
              Assign Fee
            </Button>
            <Button size="sm" onClick={() => setPayOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Record Payment
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Total Collected" value={formatMoney(totalCollected)} />
        <StatCard label="Outstanding Balance" value={formatMoney(totalOutstanding)} />
        <StatCard label="Recorded Transactions" value={payments.length} />
      </div>

      <div className="flex items-center gap-1 p-1 rounded-[var(--radius-md)] bg-surface-subtle w-fit">
        <button
          type="button"
          onClick={() => setTab('fees')}
          className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 ${
            tab === 'fees' ? 'bg-surface text-ink shadow-[var(--shadow-xs)]' : 'text-ink-muted hover:text-ink'
          }`}
        >
          Fee Assignments ({fees.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('payments')}
          className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 ${
            tab === 'payments' ? 'bg-surface text-ink shadow-[var(--shadow-xs)]' : 'text-ink-muted hover:text-ink'
          }`}
        >
          Payment History ({payments.length})
        </button>
      </div>

      {tab === 'fees' ? (
        <DataTable
          columns={feeColumns}
          rows={fees}
          actions={feeActions}
          loading={loading}
          emptyIcon={CreditCard}
          emptyTitle="No fee assignments yet"
          emptyDescription="Assign monthly or course fees to students to track balances."
        />
      ) : (
        <DataTable
          columns={paymentColumns}
          rows={payments}
          actions={paymentActions}
          loading={loading}
          emptyIcon={Receipt}
          emptyTitle="No payments recorded yet"
          emptyDescription="Record student payments to generate numbered receipts."
        />
      )}

      {/* Assign Fee Modal */}
      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Assign Fee to Student">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSubmitting(true);
            try {
              await api.post('/api/fees/assignments', {
                ...assignForm,
                amount: Number(assignForm.amount),
                discount: Number(assignForm.discount || 0),
              });
              setAssignOpen(false);
              pushToast({ title: 'Fee Assigned', variant: 'success' });
              load();
            } catch (err) {
              pushToast({ title: 'Error', message: err instanceof ApiError ? err.message : 'Failed', variant: 'error' });
            } finally {
              setSubmitting(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Student" required>
            <Select
              value={assignForm.studentId}
              onChange={(e) => {
                const s = students.find((x) => x.id === e.target.value);
                setAssignForm({
                  ...assignForm,
                  studentId: e.target.value,
                  amount: s ? String(s.monthlyFee) : assignForm.amount,
                  discount: s ? String(s.discount || 0) : assignForm.discount,
                });
              }}
            >
              <option value="">Select student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.studentCode})
                </option>
              ))}
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Title" required>
              <Input value={assignForm.title} onChange={(e) => setAssignForm({ ...assignForm, title: e.target.value })} />
            </FormField>
            <FormField label="Period (YYYY-MM)" required>
              <Input value={assignForm.feePeriod} onChange={(e) => setAssignForm({ ...assignForm, feePeriod: e.target.value })} />
            </FormField>
            <FormField label="Amount" required>
              <Input type="number" step="0.01" min="1" value={assignForm.amount} onChange={(e) => setAssignForm({ ...assignForm, amount: e.target.value })} />
            </FormField>
            <FormField label="Due Date" required>
              <Input type="date" value={assignForm.dueDate} onChange={(e) => setAssignForm({ ...assignForm, dueDate: e.target.value })} />
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAssignOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>Assign Fee</Button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Record Student Payment">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSubmitting(true);
            try {
              const res = await api.post<{ receiptNumber: string }>('/api/payments', {
                ...payForm,
                amount: Number(payForm.amount),
              });
              setPayOpen(false);
              pushToast({ title: 'Payment Recorded', message: `Receipt ${res.receiptNumber} generated.`, variant: 'success' });
              load();
            } catch (err) {
              pushToast({ title: 'Payment Error', message: err instanceof ApiError ? err.message : 'Failed', variant: 'error' });
            } finally {
              setSubmitting(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Student" required>
            <Select value={payForm.studentId} onChange={(e) => setPayForm({ ...payForm, studentId: e.target.value })}>
              <option value="">Select student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.studentCode})
                </option>
              ))}
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Amount" required>
              <Input type="number" step="0.01" min="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} />
            </FormField>
            <FormField label="Payment Date" required>
              <Input type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} />
            </FormField>
            <FormField label="Method" required>
              <Select value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="mobile_wallet">Mobile Wallet</option>
                <option value="other">Other</option>
              </Select>
            </FormField>
            <FormField label="Reference #">
              <Input value={payForm.referenceNumber} onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Notes">
            <Input value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>Save Payment</Button>
          </div>
        </form>
      </Modal>

      {/* Receipt Modal */}
      <Modal
        open={Boolean(receiptModal)}
        onClose={() => setReceiptModal(null)}
        title={`Receipt ${receiptModal?.receiptNumber || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print Receipt
            </Button>
            <Button onClick={() => setReceiptModal(null)}>Close</Button>
          </>
        }
      >
        {receiptModal && (
          <div className="space-y-3 text-sm">
            <div className="border-b border-border-hairline pb-3">
              <p className="font-semibold text-ink">{tenant?.name}</p>
              <p className="text-xs text-ink-muted">{tenant?.address || tenant?.email}</p>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-ink-muted">Student</span><span className="font-medium text-ink">{receiptModal.studentName}</span></div>
              <div className="flex justify-between"><span className="text-ink-muted">Date</span><span className="tabular-nums">{receiptModal.paymentDate}</span></div>
              <div className="flex justify-between"><span className="text-ink-muted">Method</span><span className="capitalize">{receiptModal.paymentMethod.replace(/_/g, ' ')}</span></div>
              <div className="flex justify-between"><span className="text-ink-muted">Period</span><span>{receiptModal.feePeriod}</span></div>
              <div className="flex justify-between pt-2 border-t border-border-hairline text-sm font-semibold">
                <span>Amount Paid</span>
                <span className="tabular-nums">{formatMoney(receiptModal.amount)}</span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Void Payment Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={`Void Payment ${adjustTarget?.receiptNumber || ''}`}
        size="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!adjustReason.trim() || !adjustTarget) return;
            setSubmitting(true);
            try {
              await api.post(`/api/payments/${adjustTarget.id}/adjust`, {
                adjustmentType: 'void',
                reason: adjustReason.trim(),
              });
              setAdjustTarget(null);
              pushToast({ title: 'Payment Voided & Audited', variant: 'info' });
              load();
            } finally {
              setSubmitting(false);
            }
          }}
          className="space-y-4"
        >
          <p className="text-xs text-ink-secondary">
            Historical payments are never silently deleted. Voiding preserves the receipt trail and creates a permanent adjustment & audit record.
          </p>
          <FormField label="Authorization Reason" required>
            <Input value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="e.g. Duplicate bank transfer entry" />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAdjustTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={submitting}>Confirm Void</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// =========================================================================
// EXPENSES PAGE
// =========================================================================

export function ExpensesPage() {
  const { tenant } = useAuth();
  const { pushToast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<any | null>(null);
  const [form, setForm] = useState({
    title: '',
    category: 'utilities',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMethod: 'bank_transfer',
    description: '',
  });

  const currency = tenant?.currency || 'USD';
  const formatMoney = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(v);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<any[]>(`/api/expenses?category=${encodeURIComponent(category)}`);
      setRows(res);
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    load();
  }, [load]);

  const total = rows.reduce((a, b) => a + b.amount, 0);

  const columns: ColumnDef<any>[] = [
    { key: 'title', header: 'Expense', render: (r) => <span className="font-medium text-ink">{r.title}</span> },
    { key: 'cat', header: 'Category', render: (r) => <span className="text-xs capitalize">{r.category.replace(/_/g, ' ')}</span> },
    { key: 'date', header: 'Date', render: (r) => <span className="text-xs tabular-nums">{r.expenseDate}</span> },
    { key: 'amt', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold tabular-nums">{formatMoney(r.amount)}</span> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Expenses"
        subtitle="Track operational costs across salaries, utilities, rent, and software."
        breadcrumbs={['Finance', 'Expenses']}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Expense
          </Button>
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-ink-secondary">
          Filtered Total: <strong className="text-ink tabular-nums">{formatMoney(total)}</strong>
        </p>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="sm:w-48">
          <option value="all">All Categories</option>
          {['salaries', 'rent', 'internet', 'marketing', 'utilities', 'software', 'teaching_materials', 'other'].map((c) => (
            <option key={c} value={c}>{c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}</option>
          ))}
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        actions={[{ label: 'Void Expense', danger: true, onClick: (r) => setVoidTarget(r) }]}
        loading={loading}
        emptyIcon={Receipt}
        emptyTitle="No expenses recorded"
        emptyDescription="Add an academy expense to track monthly operating totals."
      />

      <Modal open={open} onClose={() => setOpen(false)} title="Record Expense">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await api.post('/api/expenses', { ...form, amount: Number(form.amount) });
            setOpen(false);
            pushToast({ title: 'Expense Recorded', variant: 'success' });
            load();
          }}
          className="space-y-4"
        >
          <FormField label="Expense Title" required>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Category">
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {['salaries', 'rent', 'internet', 'marketing', 'utilities', 'software', 'teaching_materials', 'other'].map((c) => (
                  <option key={c} value={c}>{c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="Amount" required>
              <Input type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Date">
            <Input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
          </FormField>
          <FormField label="Description">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Save Expense</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        onConfirm={async () => {
          if (!voidTarget) return;
          await api.patch(`/api/expenses/${voidTarget.id}/void`);
          setVoidTarget(null);
          pushToast({ title: 'Expense Voided', variant: 'info' });
          load();
        }}
        title="Void Expense"
        message={`Void "${voidTarget?.title}"? This removes it from active totals while preserving the audit trail.`}
        confirmLabel="Void Expense"
      />
    </div>
  );
}

// =========================================================================
// TIMETABLE & NOTICES PAGES
// =========================================================================

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function TimetablePage() {
  const { tenant } = useAuth();
  const { pushToast } = useToast();
  const [entries, setEntries] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    batchId: '',
    teacherId: '',
    dayOfWeek: 'Monday',
    startTime: '16:00',
    endTime: '17:00',
    roomOrLink: '',
  });

  const load = useCallback(async () => {
    const [t, b, tc] = await Promise.all([
      api.get<any[]>('/api/timetable'),
      api.get<any[]>('/api/batches'),
      api.get<any[]>('/api/teachers'),
    ]);
    setEntries(t);
    setBatches(b);
    setTeachers(tc);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveSlot(confirmConflict = false) {
    try {
      const batch = batches.find((b) => b.id === form.batchId);
      await api.post('/api/timetable', {
        ...form,
        courseId: batch?.courseId || null,
        confirmConflict,
      });
      setOpen(false);
      setConflictMsg(null);
      pushToast({ title: 'Schedule Added', variant: 'success' });
      load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
        setConflictMsg(err.message);
      } else {
        pushToast({ title: 'Error', message: err instanceof ApiError ? err.message : 'Failed', variant: 'error' });
      }
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Timetable"
        subtitle={`Weekly class schedule (${tenant?.timezone || 'UTC'})`}
        breadcrumbs={['Operations', 'Timetable']}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Class Slot
          </Button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {DAYS.map((day) => {
          const dayItems = entries.filter((e) => e.dayOfWeek === day && e.status === 'scheduled');
          return (
            <Card key={day} padding="p-4">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-border-hairline">
                <h2 className="text-sm font-semibold text-ink">{day}</h2>
                <span className="text-xs text-ink-muted tabular-nums">{dayItems.length}</span>
              </div>
              {dayItems.length === 0 ? (
                <p className="text-xs text-ink-muted py-3">No classes scheduled</p>
              ) : (
                <div className="space-y-2.5">
                  {dayItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle/50 p-2.5 text-xs space-y-1"
                    >
                      <p className="font-mono font-semibold text-brand tabular-nums">
                        {item.startTime}–{item.endTime}
                      </p>
                      <p className="font-medium text-ink">{item.batchName}</p>
                      <p className="text-ink-muted">{item.teacherName}</p>
                      {item.roomOrLink && <p className="text-ink-secondary">{item.roomOrLink}</p>}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Timetable Slot">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveSlot(false);
          }}
          className="space-y-4"
        >
          {conflictMsg && (
            <div className="rounded-[var(--radius-md)] border border-warning/40 bg-warning-soft p-3 text-xs text-warning space-y-2">
              <p>{conflictMsg}</p>
              <Button size="sm" variant="secondary" onClick={() => saveSlot(true)}>
                Confirm Anyway
              </Button>
            </div>
          )}
          <FormField label="Batch">
            <Select value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })}>
              <option value="">General Class</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Day">
              <Select value={form.dayOfWeek} onChange={(e) => setForm({ ...form, dayOfWeek: e.target.value })}>
                {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </FormField>
            <FormField label="Teacher">
              <Select value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
                <option value="">Unassigned</option>
                {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
              </Select>
            </FormField>
            <FormField label="Start Time">
              <Input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
            </FormField>
            <FormField label="End Time">
              <Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Room or Online Link">
            <Input value={form.roomOrLink} onChange={(e) => setForm({ ...form, roomOrLink: e.target.value })} placeholder="e.g. Zoom Room 1" />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Add Slot</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function NoticesPage() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', message: '', priority: 'normal', expiryDate: '' });

  const load = useCallback(async () => {
    const res = await api.get<any[]>('/api/notices');
    setRows(res);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notices & Announcements"
        subtitle="Internal announcements for academy staff and administration."
        breadcrumbs={['Operations', 'Notices']}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Post Notice
          </Button>
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No notices posted"
          description="Create internal notices to keep administrators and staff aligned."
        />
      ) : (
        <div className="space-y-3">
          {rows.map((n) => (
            <Card key={n.id} padding="p-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-ink">{n.title}</h2>
                    <StatusBadge status={n.priority} />
                    {n.status === 'archived' && <StatusBadge status="archived" />}
                  </div>
                  <p className="text-sm text-ink-secondary">{n.message}</p>
                  <p className="text-xs text-ink-muted tabular-nums">
                    Posted by {n.createdByName} · {n.createdAt.slice(0, 10)}
                    {n.expiryDate ? ` · Expires ${n.expiryDate}` : ''}
                  </p>
                </div>
                {n.status === 'active' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      await api.patch(`/api/notices/${n.id}`, { status: 'archived' });
                      pushToast({ title: 'Notice Archived', variant: 'info' });
                      load();
                    }}
                  >
                    Archive
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Post Internal Notice">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await api.post('/api/notices', form);
            setOpen(false);
            setForm({ title: '', message: '', priority: 'normal', expiryDate: '' });
            pushToast({ title: 'Notice Posted', variant: 'success' });
            load();
          }}
          className="space-y-4"
        >
          <FormField label="Title" required>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Priority">
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                <option value="normal">Normal</option>
                <option value="important">Important</option>
                <option value="urgent">Urgent</option>
              </Select>
            </FormField>
            <FormField label="Expiry Date (optional)">
              <Input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Message" required>
            <Textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Publish Notice</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
