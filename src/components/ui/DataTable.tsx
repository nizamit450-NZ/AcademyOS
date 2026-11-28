import React, { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import { EmptyState } from './Primitives';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
  mobileHide?: boolean;
}

export interface RowAction<T> {
  label: string;
  onClick: (row: T) => void;
  danger?: boolean;
  hidden?: (row: T) => boolean;
}

function ActionMenu<T>({ row, actions }: { row: T; actions: RowAction<T>[] }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const visibleActions = actions.filter((a) => !a.hidden?.(row));

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (visibleActions.length === 0) return null;

  return (
    <div ref={menuRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Row actions"
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors duration-150"
      >
        <MoreVertical className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1 w-44 rounded-[var(--radius-md)] border border-border-hairline bg-surface py-1 shadow-[var(--shadow-popover)]"
        >
          {visibleActions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                action.onClick(row);
              }}
              className={`flex w-full items-center px-3 py-2 text-left text-xs font-medium transition-colors duration-150 ${
                action.danger
                  ? 'text-danger hover:bg-danger-soft'
                  : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
              }`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  actions,
  loading = false,
  onRowClick,
  emptyIcon,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your filters or create a new record.',
  emptyAction,
  renderMobileCard,
}: {
  columns: ColumnDef<T>[];
  rows: T[];
  actions?: RowAction<T>[];
  loading?: boolean;
  onRowClick?: (row: T) => void;
  emptyIcon: React.ComponentType<{ className?: string }>;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  renderMobileCard?: (row: T, actionMenu: React.ReactNode) => React.ReactNode;
}) {
  if (loading) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-border-hairline bg-surface overflow-hidden">
        <div className="divide-y divide-border-hairline">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3.5">
              <div className="h-4 w-24 rounded bg-surface-subtle animate-pulse" />
              <div className="h-4 flex-1 rounded bg-surface-subtle animate-pulse" />
              <div className="h-4 w-28 rounded bg-surface-subtle animate-pulse hidden sm:block" />
              <div className="h-4 w-16 rounded bg-surface-subtle animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <>
      {/* Desktop / Tablet table view (>= 640px) */}
      <div className="hidden sm:block rounded-[var(--radius-lg)] border border-border-hairline bg-surface overflow-hidden">
        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 bg-surface-subtle border-b border-border-hairline">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    className={`px-[var(--table-cell-x)] py-2.5 text-xs font-semibold text-ink-secondary whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {col.header}
                  </th>
                ))}
                {actions && actions.length > 0 && (
                  <th scope="col" className="w-12 px-3 py-2.5 text-right text-xs font-semibold text-ink-secondary">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors duration-150 ${
                    onRowClick ? 'cursor-pointer hover:bg-surface-hover' : 'hover:bg-surface-hover'
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-[var(--table-cell-x)] py-[var(--table-cell-y)] text-ink ${
                        col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                  {actions && actions.length > 0 && (
                    <td className="px-3 py-[var(--table-cell-y)] text-right">
                      <ActionMenu row={row} actions={actions} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Responsive Mobile Card Layout (< 640px) */}
      <div className="sm:hidden flex flex-col gap-3">
        {rows.map((row) => {
          const menu = actions && actions.length > 0 ? <ActionMenu row={row} actions={actions} /> : null;
          if (renderMobileCard) {
            return (
              <div
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className="rounded-[var(--radius-lg)] border border-border-hairline bg-surface p-4"
              >
                {renderMobileCard(row, menu)}
              </div>
            );
          }
          return (
            <div
              key={row.id}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className="rounded-[var(--radius-lg)] border border-border-hairline bg-surface p-4 flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-medium text-ink">{columns[0]?.render(row)}</div>
                {menu}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border-hairline text-xs">
                {columns
                  .slice(1)
                  .filter((c) => !c.mobileHide)
                  .map((col) => (
                    <div key={col.key} className="min-w-0">
                      <span className="block text-ink-muted">{col.header}</span>
                      <span className="text-ink-secondary">{col.render(row)}</span>
                    </div>
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
