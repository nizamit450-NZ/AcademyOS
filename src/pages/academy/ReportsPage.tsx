import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { Button, Card, FormField, Input, PageHeader, StatCard } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { api, downloadCsv } from '../../services/api';

export function ReportsPage() {
  const { tenant } = useAuth();
  const [from, setFrom] = useState('2025-01-01');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);

  const currency = tenant?.currency || 'USD';
  const formatMoney = (v: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(v);

  const load = useCallback(async () => {
    const res = await api.get<any>(`/api/reports/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    setData(res);
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) {
    return (
      <div className="space-y-5">
        <PageHeader title="Reports" subtitle="Loading analytics…" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        subtitle="Tenant-scoped operational, attendance, admission, and financial summaries."
        breadcrumbs={['Operations', 'Reports']}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print / PDF
            </Button>
            <Button
              size="sm"
              onClick={() =>
                downloadCsv(
                  `${tenant?.slug || 'academy'}-outstanding-fees.csv`,
                  ['Student Code', 'Student Name', 'Fee Title', 'Period', 'Due Date', 'Outstanding Balance'],
                  data.financial.outstandingItems.map((i: any) => [
                    i.studentCode,
                    i.studentName,
                    i.title,
                    i.feePeriod,
                    i.dueDate,
                    i.balance,
                  ])
                )
              }
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export Outstanding CSV
            </Button>
          </div>
        }
      />

      <Card padding="p-4">
        <div className="flex flex-wrap items-end gap-4">
          <FormField label="From Date">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </FormField>
          <FormField label="To Date">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </FormField>
          <Button variant="secondary" onClick={load}>
            Refresh Report
          </Button>
        </div>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Revenue Collected" value={formatMoney(data.financial.revenueTotal)} />
        <StatCard label="Operating Expenses" value={formatMoney(data.financial.expenseTotal)} />
        <StatCard label="Net Surplus" value={formatMoney(data.financial.netSurplus)} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="text-base font-semibold text-ink mb-3">Students by Course</h2>
          <div className="divide-y divide-border-hairline text-sm">
            {data.studentsByCourse.length === 0 ? (
              <p className="text-xs text-ink-muted py-4">No enrolled students.</p>
            ) : (
              data.studentsByCourse.map((row: any) => (
                <div key={row.courseName} className="py-2.5 flex justify-between">
                  <span className="text-ink">{row.courseName}</span>
                  <span className="font-semibold tabular-nums">{row.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-ink mb-3">Attendance Breakdown</h2>
          <div className="divide-y divide-border-hairline text-sm">
            {data.attendanceSummary.length === 0 ? (
              <p className="text-xs text-ink-muted py-4">No attendance recorded in this date range.</p>
            ) : (
              data.attendanceSummary.map((row: any) => (
                <div key={row.status} className="py-2.5 flex justify-between capitalize">
                  <span className="text-ink">{row.status}</span>
                  <span className="font-semibold tabular-nums">{row.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-ink mb-3">Admissions Conversion Funnel</h2>
          <div className="divide-y divide-border-hairline text-sm">
            {data.admissionsByStatus.length === 0 ? (
              <p className="text-xs text-ink-muted py-4">No admissions in this date range.</p>
            ) : (
              data.admissionsByStatus.map((row: any) => (
                <div key={row.status} className="py-2.5 flex justify-between capitalize">
                  <span className="text-ink">{row.status.replace(/_/g, ' ')}</span>
                  <span className="font-semibold tabular-nums">{row.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-ink mb-3">Outstanding Fee Balances</h2>
          <div className="divide-y divide-border-hairline text-xs">
            {data.financial.outstandingItems.length === 0 ? (
              <p className="text-xs text-ink-muted py-4">No outstanding balances.</p>
            ) : (
              data.financial.outstandingItems.map((item: any) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-ink">{item.studentName}</p>
                    <p className="text-ink-muted">{item.title} · Due {item.dueDate}</p>
                  </div>
                  <span className="font-semibold text-danger tabular-nums">{formatMoney(item.balance)}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
