import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardSummaryCard } from './dashboard-summary-card';

describe('DashboardSummaryCard', () => {
  it('shows both complete balances side by side and places the report action underneath', () => {
    const onViewReport = vi.fn();
    const longGiveAmount = '৳10,56,98,918.56';
    const longGetAmount = '৳90,50,22,26.80';
    const { container } = render(
      <DashboardSummaryCard
        giveAmount={longGiveAmount}
        getAmount={longGetAmount}
        giveLabel="আপনি দেবেন"
        getLabel="আপনি পাবেন"
        reportLabel="রিপোর্ট দেখুন"
        onViewReport={onViewReport}
      />,
    );

    const card = screen.getByTestId('dashboard-summary-card');
    expect(screen.getByTestId('summary-give-amount')).toHaveTextContent(longGiveAmount);
    expect(screen.getByTestId('summary-get-amount')).toHaveTextContent(longGetAmount);
    expect(screen.getByTestId('summary-give-amount')).not.toHaveClass('truncate');
    expect(screen.getByTestId('summary-get-amount')).not.toHaveClass('truncate');
    expect(screen.getByTestId('summary-give-amount')).toHaveClass('whitespace-nowrap');
    expect(screen.getByTestId('summary-get-amount')).toHaveClass('whitespace-nowrap');
    expect(card.querySelector('.grid.grid-cols-2')).toBeTruthy();
    expect(card.lastElementChild).toBe(screen.getByTestId('button-view-summary-report'));
    expect(container.textContent).toContain('আপনি দেবেন');
    expect(container.textContent).toContain('আপনি পাবেন');

    fireEvent.click(screen.getByTestId('button-view-summary-report'));
    expect(onViewReport).toHaveBeenCalledOnce();
  });

  it('keeps the two balance columns when the report action is unavailable', () => {
    render(
      <DashboardSummaryCard
        giveAmount="৳1,000"
        getAmount="৳2,000"
        giveLabel="You will give"
        getLabel="You will get"
        reportLabel="View report"
      />,
    );

    expect(screen.getByTestId('summary-give-amount')).toBeInTheDocument();
    expect(screen.getByTestId('summary-get-amount')).toBeInTheDocument();
    expect(screen.queryByTestId('button-view-summary-report')).not.toBeInTheDocument();
  });
});
