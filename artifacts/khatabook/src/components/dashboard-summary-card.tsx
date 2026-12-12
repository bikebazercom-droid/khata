import { ChevronRight, FileDown } from 'lucide-react';

function amountFontSize(value: string): string {
  const widthInEm = Array.from(value).reduce((width, character) => {
    if (character === '৳') return width + 0.9;
    if (character === ',' || character === '.') return width + 0.35;
    return width + 0.62;
  }, 0);
  const availableWidth = typeof window === 'undefined'
    ? 150
    : Math.min(190, window.innerWidth * 0.45);
  return `${Math.max(9, Math.min(18, availableWidth / (widthInEm * 1.04)))}px`;
}

export function DashboardSummaryCard({
  giveAmount,
  getAmount,
  giveLabel,
  getLabel,
  reportLabel,
  onViewReport,
}: {
  giveAmount: string;
  getAmount: string;
  giveLabel: string;
  getLabel: string;
  reportLabel: string;
  onViewReport?: () => void;
}) {
  return (
    <section
      aria-label="হিসাবের সারাংশ"
      data-testid="dashboard-summary-card"
      className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-[0_4px_6px_-1px_rgba(0,0,0,0.1)]"
    >
      <div className="grid grid-cols-2 divide-x divide-slate-100">
        <div className="min-w-0 px-3 py-3 text-center">
          <p
            data-testid="summary-give-amount"
            className="break-words font-extrabold leading-tight tracking-tight text-emerald-700"
            style={{ fontSize: amountFontSize(giveAmount), overflowWrap: 'anywhere' }}
          >
            {giveAmount}
          </p>
          <p data-testid="summary-give-label" className="mt-1 text-[11px] font-semibold text-slate-500">
            {giveLabel}
          </p>
        </div>
        <div className="min-w-0 px-3 py-3 text-center">
          <p
            data-testid="summary-get-amount"
            className="break-words font-extrabold leading-tight tracking-tight text-red-600"
            style={{ fontSize: amountFontSize(getAmount), overflowWrap: 'anywhere' }}
          >
            {getAmount}
          </p>
          <p data-testid="summary-get-label" className="mt-1 text-[11px] font-semibold text-slate-500">
            {getLabel}
          </p>
        </div>
      </div>
      {onViewReport && (
        <button
          type="button"
          data-testid="button-view-summary-report"
          onClick={onViewReport}
          className="flex min-h-12 w-full items-center justify-center gap-2 border-t border-slate-100 bg-blue-50/80 px-3 py-2.5 text-sm font-bold text-[#075E9F] transition-colors active:bg-blue-100"
        >
          <FileDown aria-hidden="true" className="h-5 w-5 shrink-0" />
          <span>{reportLabel}</span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
        </button>
      )}
    </section>
  );
}
