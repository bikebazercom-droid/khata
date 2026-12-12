import { ChevronRight, FileDown } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

function fitAmountToSingleLine(element: HTMLParagraphElement) {
  const availableWidth = element.clientWidth;
  if (availableWidth <= 0) return;

  let low = 6.5;
  let high = 18;
  element.style.fontSize = `${high}px`;
  if (element.scrollWidth <= availableWidth) return;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const middle = (low + high) / 2;
    element.style.fontSize = `${middle}px`;
    if (element.scrollWidth <= availableWidth) {
      low = middle;
    } else {
      high = middle;
    }
  }
  element.style.fontSize = `${low}px`;
}

function SingleLineAmount({
  amount,
  testId,
  className,
}: {
  amount: string;
  testId: string;
  className: string;
}) {
  const amountRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const element = amountRef.current;
    if (!element) return;

    let active = true;
    const fit = () => {
      if (active) fitAmountToSingleLine(element);
    };
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(fit);
    if (element.parentElement) resizeObserver?.observe(element.parentElement);

    window.addEventListener('resize', fit);
    document.fonts?.addEventListener('loadingdone', fit);
    void document.fonts?.ready.then(fit);
    fit();

    return () => {
      active = false;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', fit);
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [amount]);

  return (
    <p
      ref={amountRef}
      data-testid={testId}
      className={`w-full whitespace-nowrap font-extrabold leading-tight tracking-tight ${className}`}
      style={{ fontSize: '18px' }}
    >
      {amount}
    </p>
  );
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
          <SingleLineAmount
            amount={giveAmount}
            testId="summary-give-amount"
            className="text-emerald-700"
          />
          <p data-testid="summary-give-label" className="mt-1 text-[11px] font-semibold text-slate-500">
            {giveLabel}
          </p>
        </div>
        <div className="min-w-0 px-3 py-3 text-center">
          <SingleLineAmount
            amount={getAmount}
            testId="summary-get-amount"
            className="text-red-600"
          />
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
