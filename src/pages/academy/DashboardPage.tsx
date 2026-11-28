import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  Circle,
  CreditCard,
  GraduationCap,
  Megaphone,
  Plus,
  Search,
  UserPlus,
  Users,
} from 'lucide-react';
import { Button, Card, EmptyState, StatusBadge } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import type { NavSection } from '../../types/domain';
import { useTimeGreeting } from '../../utils/greeting';

interface DashboardData {
  kpis: {
    totalStudents: number;
    activeStudents: number;
    activeTeachers: number;
    activeCourses: number;
    activeBatches: number;
    pendingAdmissions: number;
    todaysClassesCount: number;
    monthlyCollected: number;
    outstandingFees: number;
  };
  todaysClasses: Array<{
    id: string;
    batchName: string;
    courseName: string;
    teacherName: string;
    startTime: string;
    endTime: string;
    roomOrLink: string;
  }>;
  facultyPreview?: Array<{
    id: string;
    teacherCode: string;
    fullName: string;
    email: string;
    phone: string;
    subjects: string;
    status: string;
  }>;
  feeTracker?: Array<{
    id: string;
    title: string;
    feePeriod: string;
    dueDate: string;
    status: string;
    netDue: number;
    paidAmount: number;
    studentName: string;
  }>;
  recentAdmissions: Array<{
    id: string;
    application_code: string;
    applicant_name: string;
    status: string;
    application_date: string;
    course_name: string;
  }>;
  recentPayments: Array<{
    id: string;
    receipt_number: string;
    amount: number;
    payment_date: string;
    payment_method: string;
    student_name: string;
  }>;
  activeNotices: Array<{
    id: string;
    title: string;
    message: string;
    priority: string;
    created_at: string;
  }>;
  monthlySeries: Array<{ month: string; collected: number; expenses: number }>;
  onboarding: {
    dismissed: boolean;
    hasLogo: boolean;
    hasCourse: boolean;
    hasTeacher: boolean;
    hasBatch: boolean;
    hasStudent: boolean;
  };
}

type ChartMetric = 'collected' | 'expenses' | 'net';
type DirectoryTab = 'faculty' | 'classes';
type TrackerTab = 'fees' | 'admissions' | 'payments' | 'notices';

function formatMonthLabel(ym: string): string {
  const parts = ym.split('-');
  if (parts.length !== 2) return ym;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (Number.isNaN(year) || Number.isNaN(monthIdx)) return ym;
  return new Date(year, monthIdx, 1).toLocaleDateString('en-US', { month: 'short' });
}

function formatCompactMoney(val: number, currency: string): string {
  const abs = Math.abs(val);
  const symbol = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  })
    .format(0)
    .replace(/[\d.,\s]/g, '');
  if (abs >= 1_000_000) return `${val < 0 ? '-' : ''}${symbol}${(abs / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `${val < 0 ? '-' : ''}${symbol}${(abs / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(val);
}

function ProgressRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const r = 10;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ - (clamped / 100) * circ;

  return (
    <div className="inline-flex items-center gap-2">
      <svg className="h-6 w-6 -rotate-90 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className="text-border-hairline"
        />
        <circle
          cx="12"
          cy="12"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          className={clamped >= 100 ? 'text-success' : clamped > 0 ? 'text-brand' : 'text-ink-muted'}
        />
      </svg>
      <span className="text-xs font-medium text-ink tabular-nums">{clamped}%</span>
    </div>
  );
}

export function DashboardPage({ onNavigate }: { onNavigate: (nav: NavSection) => void }) {
  const { tenant, user } = useAuth();
  const { greeting, periodLabel, formattedDate } = useTimeGreeting();

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('collected');
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number | null>(null);
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>('faculty');
  const [trackerTab, setTrackerTab] = useState<TrackerTab>('fees');
  const [trackerSearch, setTrackerSearch] = useState('');

  const currency = tenant?.currency || 'USD';
  const formatMoney = (val: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(val);

  const load = () => {
    setLoading(true);
    api
      .get<DashboardData>('/api/dashboard')
      .then((res) => {
        setData(res);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const seriesValues = useMemo(() => {
    if (!data) return [];
    return data.monthlySeries.map((m) => {
      const value =
        chartMetric === 'collected'
          ? m.collected
          : chartMetric === 'expenses'
            ? m.expenses
            : Math.max(0, m.collected - m.expenses);
      return {
        ...m,
        label: formatMonthLabel(m.month),
        value,
      };
    });
  }, [data, chartMetric]);

  const peakIdx = useMemo(() => {
    if (seriesValues.length === 0) return 0;
    let best = seriesValues.length - 1;
    let bestVal = -1;
    seriesValues.forEach((item, idx) => {
      if (item.value >= bestVal) {
        bestVal = item.value;
        best = idx;
      }
    });
    return best;
  }, [seriesValues]);

  const activeBarIdx = selectedMonthIdx !== null ? selectedMonthIdx : peakIdx;
  const maxChartVal = useMemo(() => Math.max(1, ...seriesValues.map((s) => s.value)), [seriesValues]);
  const avgChartVal = useMemo(() => {
    if (seriesValues.length === 0) return 0;
    const sum = seriesValues.reduce((acc, s) => acc + s.value, 0);
    return Math.round(sum / seriesValues.length);
  }, [seriesValues]);

  const sparklinePath = useMemo(() => {
    if (seriesValues.length < 2) return 'M 0 12 L 56 12';
    const max = Math.max(1, ...seriesValues.map((s) => s.value));
    const w = 56;
    const h = 20;
    return seriesValues
      .map((item, idx) => {
        const x = (idx / (seriesValues.length - 1)) * w;
        const y = h - 2 - (item.value / max) * (h - 4);
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [seriesValues]);

  const facultyList = data?.facultyPreview || [];
  const feeTrackerList = data?.feeTracker || [];

  const filteredTrackerItems = useMemo(() => {
    if (!data) return [];
    const q = trackerSearch.trim().toLowerCase();
    if (trackerTab === 'fees') {
      return feeTrackerList.filter(
        (f) =>
          !q ||
          f.studentName.toLowerCase().includes(q) ||
          f.title.toLowerCase().includes(q) ||
          f.feePeriod.toLowerCase().includes(q)
      );
    }
    if (trackerTab === 'admissions') {
      return data.recentAdmissions.filter(
        (a) =>
          !q ||
          a.applicant_name.toLowerCase().includes(q) ||
          (a.course_name || '').toLowerCase().includes(q) ||
          a.application_code.toLowerCase().includes(q)
      );
    }
    if (trackerTab === 'payments') {
      return data.recentPayments.filter(
        (p) =>
          !q ||
          p.student_name.toLowerCase().includes(q) ||
          p.receipt_number.toLowerCase().includes(q) ||
          p.payment_method.toLowerCase().includes(q)
      );
    }
    return data.activeNotices.filter(
      (n) => !q || n.title.toLowerCase().includes(q) || n.message.toLowerCase().includes(q)
    );
  }, [data, feeTrackerList, trackerSearch, trackerTab]);

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <div className="md:hidden">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {greeting}, {user?.fullName || 'Welcome'}!
          </h1>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 rounded-[var(--radius-xl)] border border-border-hairline bg-surface animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 h-80 rounded-[var(--radius-xl)] border border-border-hairline bg-surface animate-pulse" />
          <div className="lg:col-span-4 h-80 rounded-[var(--radius-xl)] border border-border-hairline bg-surface animate-pulse" />
        </div>
      </div>
    );
  }

  const onboardingSteps = [
    { label: 'Upload academy logo & theme', done: data.onboarding.hasLogo, nav: 'settings' as NavSection },
    { label: 'Add your first course', done: data.onboarding.hasCourse, nav: 'courses' as NavSection },
    { label: 'Add your first teacher', done: data.onboarding.hasTeacher, nav: 'teachers' as NavSection },
    { label: 'Create a class batch', done: data.onboarding.hasBatch, nav: 'batches' as NavSection },
    { label: 'Enroll your first student', done: data.onboarding.hasStudent, nav: 'students' as NavSection },
  ];
  const showOnboarding = !data.onboarding.dismissed && onboardingSteps.some((s) => !s.done);
  const selectedSeriesItem = seriesValues[activeBarIdx];
  const peakRawVal = Math.max(0, ...seriesValues.map((s) => s.value));
  const maxRefPct = peakRawVal > 0 ? Math.min(92, Math.round((peakRawVal / maxChartVal) * 86)) : 0;

  return (
    <div className="space-y-5">
      {/* Mobile / Small Screen Greeting (Desktop shows greeting in top header bar) */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="md:hidden">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {greeting}, {user?.fullName || 'Welcome'}!
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span>{periodLabel} welcome</span>
          <span aria-hidden="true">·</span>
          <span>{tenant?.name || 'Academy Workspace'}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formattedDate}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="text-xs font-medium text-brand hover:underline whitespace-nowrap"
          >
            Manage Students
          </button>
          <span className="text-xs text-border-strong" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            onClick={() => onNavigate('fees')}
            className="text-xs font-medium text-ink-secondary hover:text-ink hover:underline whitespace-nowrap"
          >
            Record Payment
          </button>
        </div>
      </div>

      {/* Optional First-Time Setup Checklist */}
      {showOnboarding && (
        <Card className="rounded-[var(--radius-xl)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-ink">Academy Setup Checklist</h2>
              <p className="text-xs text-ink-muted">Complete these quick steps at your own pace.</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await api.post('/api/dashboard/dismiss-onboarding');
                load();
              }}
            >
              Dismiss checklist
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {onboardingSteps.map((step) => (
              <button
                key={step.label}
                type="button"
                onClick={() => onNavigate(step.nav)}
                className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-border-hairline bg-surface-subtle/50 px-3 py-2.5 text-left hover:bg-surface-subtle transition-colors duration-150"
              >
                {step.done ? (
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="h-4 w-4 text-ink-muted shrink-0" aria-hidden="true" />
                )}
                <span className={`text-xs font-medium ${step.done ? 'text-ink-muted line-through' : 'text-ink'}`}>
                  {step.label}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Top Row: 3 Soft Gradient Highlight Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('students')}
          className="kpi-tint-1 group flex items-center gap-4 rounded-[var(--radius-xl)] border border-border-hairline p-4 sm:p-5 text-left transition-colors duration-150 hover:border-border-strong"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface border border-border-hairline/70 text-ink shadow-[var(--shadow-xs)]">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-ink-secondary truncate">Active Students</p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tracking-tight text-ink tabular-nums">
                {data.kpis.activeStudents}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">/ {data.kpis.totalStudents} enrolled</span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('fees')}
          className="kpi-tint-2 group flex items-center gap-4 rounded-[var(--radius-xl)] border border-border-hairline p-4 sm:p-5 text-left transition-colors duration-150 hover:border-border-strong"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface border border-border-hairline/70 text-ink shadow-[var(--shadow-xs)]">
            <CreditCard className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-ink-secondary truncate">Collected This Month</p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tracking-tight text-ink tabular-nums">
                {formatMoney(data.kpis.monthlyCollected)}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">tuition</span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('timetable')}
          className="kpi-tint-3 group flex items-center gap-4 rounded-[var(--radius-xl)] border border-border-hairline p-4 sm:p-5 text-left transition-colors duration-150 hover:border-border-strong"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-surface border border-border-hairline/70 text-ink shadow-[var(--shadow-xs)]">
            <CalendarDays className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-ink-secondary truncate">Today&apos;s Classes</p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tracking-tight text-ink tabular-nums">
                {data.kpis.todaysClassesCount}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">
                {data.kpis.activeBatches} active batches
              </span>
            </div>
          </div>
        </button>
      </div>

      {/* Compact Secondary KPI Strip */}
      <div className="rounded-[var(--radius-xl)] border border-border-hairline bg-surface grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border-hairline">
        <button
          type="button"
          onClick={() => onNavigate('teachers')}
          className="px-4 py-3 text-left hover:bg-surface-subtle/60 transition-colors duration-150 rounded-tl-[var(--radius-xl)]"
        >
          <p className="text-xs text-ink-muted">Active Teachers</p>
          <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">{data.kpis.activeTeachers}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('courses')}
          className="px-4 py-3 text-left hover:bg-surface-subtle/60 transition-colors duration-150"
        >
          <p className="text-xs text-ink-muted">Active Courses</p>
          <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">{data.kpis.activeCourses}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('admissions')}
          className="px-4 py-3 text-left hover:bg-surface-subtle/60 transition-colors duration-150"
        >
          <p className="text-xs text-ink-muted">Pending Admissions</p>
          <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">{data.kpis.pendingAdmissions}</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('fees')}
          className="px-4 py-3 text-left hover:bg-surface-subtle/60 transition-colors duration-150 rounded-br-[var(--radius-xl)]"
        >
          <p className="text-xs text-ink-muted">Outstanding Fees</p>
          <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">
            {formatMoney(data.kpis.outstandingFees)}
          </p>
        </button>
      </div>

      {/* Middle 2-Column Split: Cashflow Bar Chart + Faculty / Schedule Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Featured Chart Card */}
        <Card className="lg:col-span-8 rounded-[var(--radius-xl)] flex flex-col justify-between" padding="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base sm:text-lg font-semibold text-ink tracking-tight">Fee Cashflow</h2>
              <div
                role="tablist"
                aria-label="Chart metric"
                className="inline-flex items-center gap-1 rounded-[var(--radius-md)] bg-surface-subtle p-0.5"
              >
                {(['collected', 'expenses', 'net'] as ChartMetric[]).map((metric) => (
                  <button
                    key={metric}
                    type="button"
                    role="tab"
                    aria-selected={chartMetric === metric}
                    onClick={() => setChartMetric(metric)}
                    className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium capitalize transition-colors duration-150 whitespace-nowrap ${
                      chartMetric === metric
                        ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {metric}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <span className="text-xl sm:text-2xl font-bold tracking-tight text-ink tabular-nums">
                  {formatMoney(avgChartVal)}
                </span>
                <span className="ml-1.5 text-xs text-ink-muted">avg / mo</span>
              </div>
              <svg
                width="56"
                height="20"
                viewBox="0 0 56 20"
                className="text-ink-muted shrink-0"
                aria-hidden="true"
              >
                <path
                  d={sparklinePath}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          {/* Chart Canvas */}
          <div className="relative flex gap-3 sm:gap-4 items-end h-56 pt-6">
            {/* Y-Axis Scale */}
            <div className="flex flex-col justify-between h-44 pb-6 text-[11px] font-mono text-ink-muted tabular-nums shrink-0 text-right w-11">
              <span>{formatCompactMoney(maxChartVal, currency)}</span>
              <span>{formatCompactMoney(Math.round(maxChartVal * 0.66), currency)}</span>
              <span>{formatCompactMoney(Math.round(maxChartVal * 0.33), currency)}</span>
              <span>{formatCompactMoney(0, currency)}</span>
            </div>

            {/* Bars Plot */}
            <div className="relative flex-1 h-44 pb-6">
              {/* Peak Dashed Reference Line */}
              {peakRawVal > 0 && (
                <div
                  className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                  style={{ bottom: `calc(24px + ${maxRefPct}% * 0.85)` }}
                >
                  <span className="chart-ref-badge rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none mr-1.5 shrink-0">
                    max
                  </span>
                  <div className="chart-ref-line flex-1" />
                </div>
              )}

              <div className="grid grid-cols-6 gap-2 sm:gap-3.5 h-full items-end">
                {seriesValues.map((item, idx) => {
                  const pct = peakRawVal > 0 ? Math.max(16, Math.round((item.value / maxChartVal) * 86)) : 16;
                  const isActive = idx === activeBarIdx;
                  return (
                    <button
                      key={item.month}
                      type="button"
                      onClick={() => setSelectedMonthIdx(idx)}
                      aria-label={`${item.label}: ${formatMoney(item.value)}`}
                      className="group relative flex flex-col items-center justify-end h-full focus:outline-none"
                    >
                      <div className="relative w-full flex-1 flex items-end justify-center">
                        <div
                          className={`relative w-full max-w-[74px] rounded-[14px] transition-all duration-150 ${
                            isActive
                              ? 'chart-bar-active border border-brand/35 shadow-[var(--shadow-xs)]'
                              : 'chart-bar-hatched border border-border-hairline/70 group-hover:border-border-strong'
                          }`}
                          style={{ height: `${pct}%` }}
                        >
                          <span
                            className={`absolute left-1/2 -translate-x-1/2 -top-3.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap shadow-[var(--shadow-xs)] transition-colors duration-150 ${
                              isActive
                                ? 'bg-brand text-brand-fg'
                                : 'bg-surface border border-border-hairline text-ink-secondary'
                            }`}
                          >
                            {formatCompactMoney(item.value, currency)}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`mt-2 text-xs tabular-nums ${
                          isActive ? 'font-semibold text-brand' : 'text-ink-muted'
                        }`}
                      >
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Selected Month Breakdown Footer */}
          {selectedSeriesItem && (
            <div className="mt-4 pt-3.5 border-t border-border-hairline flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium text-ink">{selectedSeriesItem.label} breakdown</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Collected {formatMoney(selectedSeriesItem.collected)}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Expenses {formatMoney(selectedSeriesItem.expenses)}</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1 font-medium text-brand hover:underline whitespace-nowrap"
              >
                Full financial report
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </Card>

        {/* Right: Faculty & Today's Classes Directory Card */}
        <Card className="lg:col-span-4 rounded-[var(--radius-xl)] flex flex-col" padding="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div
              role="tablist"
              aria-label="Directory view"
              className="inline-flex items-center gap-1 rounded-[var(--radius-md)] bg-surface-subtle p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={directoryTab === 'faculty'}
                onClick={() => setDirectoryTab('faculty')}
                className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                  directoryTab === 'faculty'
                    ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Faculty
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={directoryTab === 'classes'}
                onClick={() => setDirectoryTab('classes')}
                className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                  directoryTab === 'classes'
                    ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Today&apos;s Classes
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate(directoryTab === 'faculty' ? 'teachers' : 'timetable')}
              className="text-xs font-medium text-ink-muted hover:text-ink transition-colors duration-150 whitespace-nowrap"
            >
              See all
            </button>
          </div>

          <div className="flex-1 flex flex-col justify-between">
            {directoryTab === 'faculty' ? (
              facultyList.length === 0 ? (
                <div className="my-auto py-4">
                  <EmptyState
                    icon={Users}
                    title="No teachers added yet"
                    description="Add instructors to assign batches and track class schedules."
                  />
                </div>
              ) : (
                <div className="divide-y divide-border-hairline">
                  {facultyList.map((teacher) => {
                    const tInitials = teacher.fullName
                      .split(' ')
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase();
                    return (
                      <div key={teacher.id} className="py-3 flex items-center justify-between gap-3 first:pt-1">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand text-xs font-semibold border border-border-hairline">
                            {tInitials || 'T'}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink truncate">{teacher.fullName}</p>
                            <p className="text-xs text-ink-muted truncate">
                              {teacher.email || teacher.subjects || teacher.phone || teacher.teacherCode}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate('teachers')}
                          aria-label={`Open ${teacher.fullName} in Teachers`}
                          className="rounded-[var(--radius-md)] p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150 shrink-0"
                        >
                          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )
            ) : data.todaysClasses.length === 0 ? (
              <div className="my-auto py-4">
                <EmptyState
                  icon={CalendarDays}
                  title="No classes scheduled today"
                  description="Classes assigned for today's weekday will appear here."
                />
              </div>
            ) : (
              <div className="divide-y divide-border-hairline">
                {data.todaysClasses.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-3 first:pt-1">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{c.batchName || c.courseName}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {c.teacherName || 'Unassigned'} {c.roomOrLink ? `· ${c.roomOrLink}` : ''}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-ink-secondary tabular-nums shrink-0">
                      {c.startTime}–{c.endTime}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => onNavigate(directoryTab === 'faculty' ? 'teachers' : 'timetable')}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-[var(--radius-xl)] border border-border-hairline bg-surface px-4 py-2.5 text-xs font-semibold text-ink hover:bg-surface-subtle hover:border-border-strong transition-colors duration-150 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {directoryTab === 'faculty' ? 'Add Teacher' : 'Schedule Class'}
            </button>
          </div>
        </Card>
      </div>

      {/* Bottom Row: Interactive Academy Activity & Progress Tracker */}
      <Card className="rounded-[var(--radius-xl)]" padding="p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base sm:text-lg font-semibold text-ink tracking-tight">Academy Tracker</h2>
            <div
              role="tablist"
              aria-label="Tracker dataset"
              className="inline-flex flex-wrap items-center gap-1 rounded-[var(--radius-md)] bg-surface-subtle p-0.5"
            >
              {(
                [
                  { id: 'fees', label: 'Fee Progress' },
                  { id: 'admissions', label: 'Admissions' },
                  { id: 'payments', label: 'Payments' },
                  { id: 'notices', label: 'Notices' },
                ] as Array<{ id: TrackerTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={trackerTab === tab.id}
                  onClick={() => setTrackerTab(tab.id)}
                  className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                    trackerTab === tab.id
                      ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full md:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            <input
              type="search"
              value={trackerSearch}
              onChange={(e) => setTrackerSearch(e.target.value)}
              placeholder="Filter records…"
              aria-label="Filter tracker records"
              className="w-full h-9 rounded-[var(--radius-lg)] border border-border-hairline bg-surface-subtle/60 pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:bg-surface focus:outline-none transition-colors duration-150"
            />
          </div>
        </div>

        {/* Fee Progress Table */}
        {trackerTab === 'fees' &&
          (filteredTrackerItems.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No fee records match"
              description="Fee invoices assigned to students will show payment progress here."
              action={
                <Button size="sm" variant="secondary" onClick={() => onNavigate('fees')}>
                  Open Fees & Payments
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-hairline text-xs font-medium text-ink-muted">
                    <th className="py-2.5 pr-4">Student & Invoice</th>
                    <th className="py-2.5 px-4">Progress</th>
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-4">Due Date</th>
                    <th className="py-2.5 px-4 text-right">Net Due</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 pl-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline text-sm">
                  {(filteredTrackerItems as NonNullable<DashboardData['feeTracker']>).map((item) => {
                    const pct = item.netDue > 0 ? (item.paidAmount / item.netDue) * 100 : item.status === 'paid' ? 100 : 0;
                    return (
                      <tr key={item.id} className="hover:bg-surface-hover transition-colors duration-150">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-ink">{item.studentName}</p>
                          <p className="text-xs text-ink-muted">{item.title}</p>
                        </td>
                        <td className="py-3 px-4">
                          <ProgressRing percent={pct} />
                        </td>
                        <td className="py-3 px-4 text-xs text-ink-secondary whitespace-nowrap">{item.feePeriod}</td>
                        <td className="py-3 px-4 text-xs text-ink-secondary tabular-nums whitespace-nowrap">
                          {item.dueDate}
                        </td>
                        <td className="py-3 px-4 text-right text-sm font-medium text-ink tabular-nums whitespace-nowrap">
                          {formatMoney(item.netDue)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="py-3 pl-4 text-right">
                          <button
                            type="button"
                            onClick={() => onNavigate('fees')}
                            aria-label={`View fee for ${item.studentName}`}
                            className="inline-flex items-center justify-center rounded-[var(--radius-md)] p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
                          >
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}

        {/* Admissions Table */}
        {trackerTab === 'admissions' &&
          (filteredTrackerItems.length === 0 ? (
            <EmptyState
              icon={UserPlus}
              title="No admissions found"
              description="New student inquiries and trial applications appear here."
              action={
                <Button size="sm" variant="secondary" onClick={() => onNavigate('admissions')}>
                  Add Admission Inquiry
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-hairline text-xs font-medium text-ink-muted">
                    <th className="py-2.5 pr-4">Applicant</th>
                    <th className="py-2.5 px-4">Code</th>
                    <th className="py-2.5 px-4">Course Interest</th>
                    <th className="py-2.5 px-4">Applied Date</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 pl-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline text-sm">
                  {(filteredTrackerItems as DashboardData['recentAdmissions']).map((a) => (
                    <tr key={a.id} className="hover:bg-surface-hover transition-colors duration-150">
                      <td className="py-3 pr-4 font-medium text-ink">{a.applicant_name}</td>
                      <td className="py-3 px-4 font-mono text-xs text-ink-muted">{a.application_code}</td>
                      <td className="py-3 px-4 text-xs text-ink-secondary">{a.course_name || 'General inquiry'}</td>
                      <td className="py-3 px-4 text-xs text-ink-secondary tabular-nums">{a.application_date}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('admissions')}
                          aria-label={`Open admission for ${a.applicant_name}`}
                          className="inline-flex items-center justify-center rounded-[var(--radius-md)] p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
                        >
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {/* Payments Table */}
        {trackerTab === 'payments' &&
          (filteredTrackerItems.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No payments recorded"
              description="Completed tuition payments and receipts appear here."
              action={
                <Button size="sm" variant="secondary" onClick={() => onNavigate('fees')}>
                  Record Payment
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-hairline text-xs font-medium text-ink-muted">
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 px-4">Receipt</th>
                    <th className="py-2.5 px-4">Method</th>
                    <th className="py-2.5 px-4">Payment Date</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 pl-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline text-sm">
                  {(filteredTrackerItems as DashboardData['recentPayments']).map((p) => (
                    <tr key={p.id} className="hover:bg-surface-hover transition-colors duration-150">
                      <td className="py-3 pr-4 font-medium text-ink">{p.student_name}</td>
                      <td className="py-3 px-4 font-mono text-xs text-ink-muted">{p.receipt_number}</td>
                      <td className="py-3 px-4 text-xs text-ink-secondary capitalize">{p.payment_method}</td>
                      <td className="py-3 px-4 text-xs text-ink-secondary tabular-nums">{p.payment_date}</td>
                      <td className="py-3 px-4 text-right font-semibold text-ink tabular-nums">
                        {formatMoney(p.amount)}
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('fees')}
                          aria-label={`View receipt ${p.receipt_number}`}
                          className="inline-flex items-center justify-center rounded-[var(--radius-md)] p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
                        >
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {/* Notices Table */}
        {trackerTab === 'notices' &&
          (filteredTrackerItems.length === 0 ? (
            <EmptyState
              icon={Megaphone}
              title="No active notices"
              description="Post internal announcements from the Notices page."
              action={
                <Button size="sm" variant="secondary" onClick={() => onNavigate('notices')}>
                  Post Notice
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-hairline text-xs font-medium text-ink-muted">
                    <th className="py-2.5 pr-4">Notice</th>
                    <th className="py-2.5 px-4">Priority</th>
                    <th className="py-2.5 px-4">Posted</th>
                    <th className="py-2.5 pl-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline text-sm">
                  {(filteredTrackerItems as DashboardData['activeNotices']).map((n) => (
                    <tr key={n.id} className="hover:bg-surface-hover transition-colors duration-150">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-ink">{n.title}</p>
                        <p className="text-xs text-ink-muted line-clamp-1">{n.message}</p>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={n.priority} />
                      </td>
                      <td className="py-3 px-4 text-xs text-ink-secondary tabular-nums whitespace-nowrap">
                        {n.created_at.slice(0, 10)}
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('notices')}
                          aria-label={`View notice ${n.title}`}
                          className="inline-flex items-center justify-center rounded-[var(--radius-md)] p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
                        >
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </Card>
    </div>
  );
}
