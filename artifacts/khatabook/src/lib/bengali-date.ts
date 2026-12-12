export const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];

export const BN_MONTHS_SHORT = [
  'জান.', 'ফেব.', 'মার.', 'এপ্রি.', 'মে', 'জুন',
  'জুল.', 'আগ.', 'সেপ.', 'অক্টো.', 'নভে.', 'ডিসে.',
];

export const BN_DAYS_COLUMNS = ['র', 'সো', 'ম', 'বু', 'বৃ', 'শু', 'শ'];
export const BN_DAYS_SHORT = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহস্পতি', 'শুক্র', 'শনি'];

export function formatBengaliDateInput(date: Date, lang: 'bn' | 'en' = 'bn'): string {
  if (lang === 'en') {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
  }
  return `${date.getDate()} ${BN_MONTHS_SHORT[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatLocalizedDateInput(date: Date, lang: 'bn' | 'en'): string {
  if (lang === 'bn') return formatBengaliDateInput(date);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}