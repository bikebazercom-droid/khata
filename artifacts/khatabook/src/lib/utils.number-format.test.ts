import { describe, expect, it } from 'vitest';
import {
  formatCurrency,
  formatCurrencyTyping,
  formatEnglishNumber,
  toEnglishDigits,
} from './utils';

describe('English digit formatting', () => {
  it('formats balances with Bangladesh grouping and ASCII digits', () => {
    expect(formatEnglishNumber(105_698_918.56)).toBe('10,56,98,918.56');
    expect(formatCurrency(105_698_918.56)).toBe('৳10,56,98,918.56');
    expect(formatCurrency(5000)).toBe('৳5,000');
  });

  it('converts Bengali numeral input to ASCII without changing surrounding text', () => {
    expect(toEnglishDigits('৳ ১২,৩৪৫.৬৭ টাকা')).toBe('৳ 12,345.67 টাকা');
  });

  it('keeps the number of decimal places already typed in the calculator', () => {
    expect(formatCurrencyTyping('0.5', 0.5)).toBe('৳0.5');
    expect(formatCurrencyTyping('0.50', 0.5)).toBe('৳0.50');
  });
});
