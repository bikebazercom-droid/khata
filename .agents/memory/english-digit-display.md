---
name: English-digit display rule
description: BanglaKhata displays numeric amounts and calculations with ASCII digits in both Bengali and English.
---

Display amounts, balances, calculator expressions and results, report values, dates, and counts with ASCII digits (`0–9`) regardless of the selected language. Normalize Bengali-digit input when users enter amounts, but preserve Bengali labels and prose. Keep the existing taka symbol and Bangladesh/Indian-style grouping.

**Why:** The user explicitly requires amounts, calculations, balances, and calculator input/output to use English digits in every app language, even when users type Bengali digits.

**How to apply:** Use shared number-formatting utilities for financial values, normalize numeric input before evaluating or saving it, and convert locale-generated output back to ASCII digits before rendering.
