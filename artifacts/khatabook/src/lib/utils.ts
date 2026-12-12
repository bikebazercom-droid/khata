import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const HTML_ESCAPE_CHARACTERS: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE_CHARACTERS[character] ?? character);
}

// ── Bengali numeral helpers ────────────────────────────────────────────────────

/** Maps ASCII digits to their Unicode Bengali equivalents. */
const EN_TO_BN: Readonly<Record<string, string>> = {
  '0': '০', '1': '১', '2': '২', '3': '৩', '4': '৪',
  '5': '৫', '6': '৬', '7': '৭', '8': '৮', '9': '৯',
} as const;

/**
 * Converts a formatted English-digit string to Bengali digits,
 * leaving all other characters (commas, period, ৳) unchanged.
 * Exported so other modules (e.g. receiptCanvas.ts) can reuse the same map.
 */
export function toBengaliDigits(str: string): string {
  return str.split('').map(ch => EN_TO_BN[ch] ?? ch).join('');
}

const BN_TO_EN: Readonly<Record<string, string>> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

/** Converts Bengali numerals to ASCII digits without changing other text. */
export function toEnglishDigits(value: string): string {
  return value.replace(/[০-৯]/g, (digit) => BN_TO_EN[digit] ?? digit);
}

/**
 * Formats a number with ASCII digits and Indian-style grouping
 * (used in Bangladesh: lakhs/crores), regardless of the selected language.
 *
 * - Whole numbers show no decimal places  (2,500)
 * - Decimal amounts show exactly 2 places (2,332.82)
 */
export function formatEnglishNumber(amount: number): string {
  const hasDecimal = !Number.isInteger(amount);
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: hasDecimal ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** @deprecated Use formatEnglishNumber; retained for existing imports. */
export function formatBengaliNumber(amount: number): string {
  return formatEnglishNumber(amount);
}

/**
 * Formats a monetary amount with the ৳ prefix and ASCII digits.
 * Examples:  2500   → ৳2,500
 *            2332.82 → ৳2,332.82
 */
export function formatCurrency(amount: number): string {
  return `৳${formatEnglishNumber(amount)}`;
}

/**
 * Like formatCurrency, but for the live calculator big-display while the user
 * is still typing an operand. Shows exactly as many decimal places as the user
 * has already typed — no automatic trailing-zero padding.
 *
 * Examples:
 *   ("0.5",  0.5)  → "৳0.5"   (not "৳0.50")
 *   ("0.50", 0.5)  → "৳0.50"  (user typed the trailing zero)
 *   ("100",  100)  → "৳100"
 *   ("0.",   0)    → "৳0."     (caller must append trailing dot separately)
 */
export function formatCurrencyTyping(rawStr: string, amount: number): string {
  if (isNaN(amount)) return '৳0';
  const dotIdx = rawStr.indexOf('.');
  // Exact number of decimal digits the user has typed so far (capped at 2)
  const decDigits = dotIdx === -1 ? 0 : Math.min(rawStr.length - dotIdx - 1, 2);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decDigits,
    maximumFractionDigits: 2,
  }).format(Math.abs(amount));
  return `৳${formatted}`;
}

/**
 * Evaluates an expression typed into the custom on-screen calculator keypad
 * (e.g. "10+5+40*5/10%"), using classic sequential four-function-calculator
 * semantics rather than algebraic operator precedence — i.e. operations are
 * applied strictly in the order they were pressed (like a physical adding
 * machine), which is what real ledger/cash-register calculators do and is
 * required for chained "%" tokens to resolve to the expected total.
 *
 * Percent handling ("standard ledger calculator" convention):
 * - After + or -, "N%" means "N percent OF the running total so far"
 *   (e.g. 100+10% = 100 + 10 = 110).
 * - After * or /, "N%" means the literal fraction N/100
 *   (e.g. 200*10% = 20, 275/10% = 275/0.1 = 2750).
 *
 * Only digits, ".", "%", and the operators + - * / are ever allowed through,
 * so this cannot execute arbitrary JS. Returns null if the expression is
 * empty, malformed (dangling/doubled operators, stray characters), or
 * fails to evaluate to a finite number (including division by zero).
 */
export function evaluateCalculatorExpression(raw: string): number | null {
  // Strip whitespace, then normalize any trailing decimal point so that
  // "2332." evaluates as "2332" rather than returning null mid-keystroke.
  // Without this the live display snaps to ৳0 the moment the user presses
  // "." and before they type the first decimal digit.
  const trimmed = raw.replace(/\s+/g, '').replace(/\.(?=[+\-*/]|$)/g, '');
  if (!trimmed) return null;

  // Only allow digits, ., %, and the four basic operators.
  if (!/^[0-9+\-*/.%]+$/.test(trimmed)) return null;
  // Reject dangling operators at the end, e.g. "500+".
  if (/[+\-*/]$/.test(trimmed)) return null;
  // Reject consecutive operators, e.g. "5**2" / "5+-2".
  if (/[+\-*/]{2,}/.test(trimmed)) return null;
  // "%" may only ever be preceded by a digit and followed by an operator or
  // the end of the string — reject things like "%5" or "10%%".
  if (/%[0-9%]/.test(trimmed) || /^%/.test(trimmed)) return null;

  // Tokenize into number tokens (optionally trailed by "%") and single-char
  // operator tokens, verifying every character is consumed by a token in
  // sequence (no gaps = no unrecognized fragments slip through).
  const tokenPattern = /(\d+(?:\.\d+)?%?)|([+\-*/])/g;
  const tokens: string[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(trimmed)) !== null) {
    if (match.index !== cursor) return null;
    tokens.push(match[0]);
    cursor = tokenPattern.lastIndex;
  }
  if (cursor !== trimmed.length || tokens.length === 0) return null;

  const isOperator = (t: string) => t === '+' || t === '-' || t === '*' || t === '/';
  if (isOperator(tokens[0])) return null;

  type Decimal = { numerator: bigint; denominator: bigint };
  const gcd = (left: bigint, right: bigint): bigint => {
    let a = left < 0n ? -left : left;
    let b = right < 0n ? -right : right;
    while (b !== 0n) [a, b] = [b, a % b];
    return a || 1n;
  };
  const decimal = (numerator: bigint, denominator = 1n): Decimal => {
    const sign = denominator < 0n ? -1n : 1n;
    const divisor = gcd(numerator, denominator);
    return { numerator: (numerator / divisor) * sign, denominator: (denominator / divisor) * sign };
  };
  const fromString = (value: string): Decimal => {
    const [whole, fraction = ''] = value.split('.');
    return decimal(BigInt(`${whole}${fraction}`), 10n ** BigInt(fraction.length));
  };
  const add = (a: Decimal, b: Decimal) => decimal(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
  const subtract = (a: Decimal, b: Decimal) => decimal(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator);
  const multiply = (a: Decimal, b: Decimal) => decimal(a.numerator * b.numerator, a.denominator * b.denominator);
  const divide = (a: Decimal, b: Decimal) => b.numerator === 0n
    ? null
    : decimal(a.numerator * b.denominator, a.denominator * b.numerator);
  const toNumber = (value: Decimal) => Number(value.numerator) / Number(value.denominator);
  const toRoundedCurrency = (value: Decimal) => {
    const scaled = value.numerator * 100n;
    let cents = scaled / value.denominator;
    const remainder = scaled % value.denominator;
    // Match Math.round's midpoint behavior while deciding the rounding exactly.
    if (scaled >= 0n && remainder * 2n >= value.denominator) cents += 1n;
    if (scaled < 0n && -remainder * 2n > value.denominator) cents -= 1n;
    return Number(cents) / 100;
  };

  const firstToken = tokens[0];
  let acc = fromString(firstToken.endsWith('%') ? firstToken.slice(0, -1) : firstToken);
  if (firstToken.endsWith('%')) acc = decimal(acc.numerator, acc.denominator * 100n);

  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const operandToken = tokens[i + 1];
    if (!isOperator(op) || operandToken === undefined || isOperator(operandToken)) return null;

    const isPercent = operandToken.endsWith('%');
    let value = fromString(isPercent ? operandToken.slice(0, -1) : operandToken);
    if (isPercent) value = decimal(value.numerator, value.denominator * 100n);
    if ((op === '+' || op === '-') && isPercent) value = multiply(acc, value);

    switch (op) {
      case '+': acc = add(acc, value); break;
      case '-': acc = subtract(acc, value); break;
      case '*': acc = multiply(acc, value); break;
      case '/':
        {
          const result = divide(acc, value);
          if (!result) return null;
          acc = result;
        }
        break;
    }
  }

  const result = tokens.length > 1 ? toRoundedCurrency(acc) : toNumber(acc);
  if (!Number.isFinite(result)) return null;
  // Preserve all intermediate precision; currency expressions round to cents once.
  return result;
}

/** Converts internal "*"/"/" operator characters to the "×"/"÷" symbols used
 * on the keypad, for display in the live formula sub-bar. */
export function formatExpressionForDisplay(expr: string): string {
  return expr.replace(/\*/g, '×').replace(/\//g, '÷');
}

/** Formats a number for re-insertion into the calculator expression buffer
 * (e.g. after pressing "="), stripping floating-point noise. */
export function trimNumberForExpression(value: number): string {
  return Number(value.toFixed(2)).toString();
}
