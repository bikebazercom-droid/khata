import { useEffect, useMemo, useState } from 'react';
import { Eye, Search, Trash2 } from 'lucide-react';
import { useLanguage } from '@/lib/i18n';
import { toEnglishDigits } from '@/lib/utils';
import { deleteInvoiceHistory, INVOICE_HISTORY_EVENT, readInvoiceHistory, type InvoiceHistoryAction, type InvoiceHistoryRecord } from './invoice-history';

export function InvoiceList({ onOpen }: { onOpen: (record: InvoiceHistoryRecord, action: InvoiceHistoryAction) => void }) {
  const { lang } = useLanguage();
  const en = lang === 'en';
  const [records, setRecords] = useState(readInvoiceHistory);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  useEffect(() => {
    const refresh = () => setRecords(readInvoiceHistory());
    window.addEventListener(INVOICE_HISTORY_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(INVOICE_HISTORY_EVENT, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  const visible = useMemo(() => records.filter((record) =>
    (filter === 'all' || record.type === filter) &&
    `${record.customerName} ${record.customerPhone} ${record.number}`.toLowerCase().includes(search.toLowerCase()),
  ), [records, filter, search]);
  const money = (record: InvoiceHistoryRecord) => {
    try { return toEnglishDigits(new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'bn-BD', { style: 'currency', currency: record.currency }).format(record.total)); }
    catch { return toEnglishDigits(`${record.total.toFixed(2)} ${record.currency}`); }
  };
  return <main className="h-full overflow-auto bg-slate-50 p-3 md:p-6">
    <div className="mx-auto max-w-6xl">
      <h2 className="text-xl font-bold text-slate-900">{en ? 'Invoice List' : 'ইনভয়েস তালিকা'}</h2>
      <div className="my-4 flex flex-col gap-2 md:flex-row">
        <label className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input data-testid="input-invoice-history-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={en ? 'Search customer, phone, or invoice number' : 'গ্রাহক, ফোন বা ইনভয়েস নম্বর খুঁজুন'} className="min-h-10 w-full rounded-lg border bg-white pl-9 pr-3 text-sm" /></label>
        <select data-testid="select-invoice-history-type" value={filter} onChange={(e) => setFilter(e.target.value)} className="min-h-10 rounded-lg border bg-white px-3 text-sm">
          <option value="all">{en ? 'All Invoices' : 'সব ইনভয়েস'}</option><option value="Business">{en ? 'Business Invoices' : 'বিজনেস ইনভয়েস'}</option><option value="Gold">{en ? 'Gold Invoices' : 'গোল্ড ইনভয়েস'}</option>
        </select>
      </div>
      <div className="hidden overflow-x-auto rounded-xl border bg-white md:block">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr>{[en?'Invoice No.':'ইনভয়েস নং',en?'Date':'তারিখ',en?'Type':'ধরন',en?'Customer Name':'গ্রাহকের নাম',en?'Total Amount':'মোট',en?'Actions':'কাজ'].map((x)=><th key={x} className="px-3 py-3">{x}</th>)}</tr></thead>
          <tbody>{visible.map((record)=><tr key={record.id} className="border-t">
            <td className="px-3 py-3 font-semibold">{record.number}</td><td className="px-3 py-3">{record.date}</td>
            <td className="px-3 py-3"><span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">{record.type}</span></td>
            <td className="px-3 py-3">{record.customerName || '—'}<small className="block text-slate-500">{record.customerPhone}</small></td><td className="px-3 py-3 font-semibold">{money(record)}</td>
            <td className="px-3 py-3"><div className="flex gap-1">
              <button data-testid={`button-history-open-${record.id}`} title={en?'View / Edit':'দেখুন / সম্পাদনা'} onClick={()=>onOpen(record,'open')} className="rounded p-2 hover:bg-slate-100"><Eye className="h-4 w-4"/></button>
              <button data-testid={`button-history-delete-${record.id}`} title={en?'Delete':'মুছুন'} onClick={()=>{if(window.confirm(en?'Delete this invoice from history?':'ইতিহাস থেকে ইনভয়েসটি মুছবেন?')){deleteInvoiceHistory(record.id);setRecords(readInvoiceHistory());}}} className="rounded p-2 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4"/></button>
            </div></td></tr>)}
            {!visible.length && <tr><td colSpan={6} className="p-10 text-center text-slate-500">{en?'No saved invoices found.':'কোনো সংরক্ষিত ইনভয়েস নেই।'}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 md:hidden">
        {visible.map((record) => <article key={record.id} className="rounded-xl border bg-white p-3 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="break-all font-semibold text-slate-900">{record.number}</p><p className="mt-1 text-xs text-slate-500">{record.date} · {record.type}</p></div>
            <p className="shrink-0 text-right font-semibold text-slate-900">{money(record)}</p>
          </div>
          <p className="mt-2 text-sm font-medium">{record.customerName || '—'}</p>
          {record.customerPhone && <p className="text-xs text-slate-500">{record.customerPhone}</p>}
          <div className="mt-2 flex justify-end gap-2 border-t pt-2">
            <button type="button" data-testid={`button-history-open-${record.id}`} onClick={() => onOpen(record, 'open')} aria-label={en ? 'View invoice' : 'ইনভয়েস দেখুন'} className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-blue-900 hover:bg-blue-50"><Eye className="h-4 w-4" />{en ? 'View' : 'দেখুন'}</button>
            <button type="button" data-testid={`button-history-delete-${record.id}`} onClick={() => { if (window.confirm(en ? 'Delete this invoice from history?' : 'ইতিহাস থেকে ইনভয়েসটি মুছবেন?')) { deleteInvoiceHistory(record.id); setRecords(readInvoiceHistory()); } }} aria-label={en ? 'Delete invoice' : 'ইনভয়েস মুছুন'} className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" />{en ? 'Delete' : 'মুছুন'}</button>
          </div>
        </article>)}
        {!visible.length && <p className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">{en ? 'No saved invoices found.' : 'কোনো সংরক্ষিত ইনভয়েস নেই।'}</p>}
      </div>
    </div>
  </main>;
}
