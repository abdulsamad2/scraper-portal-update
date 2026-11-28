import Link from 'next/link';
import { fetchDropJoinsPage } from '@/lib/dropJoins';

/** A short summary of today's held drops that went on sale; the full, permanent list is in Order analysis. */

const REASON: Record<string, string> = { new_seats: 'New seats', price_cut: 'Price cut', returned: 'Came back', undercut: 'Far under section' };

export default async function JoinedDrops() {
  const { totals } = await fetchDropJoinsPage({ from: Date.now() - 86400_000, page: 1, pageSize: 1 });
  const joined = totals.reduce((a, t) => a + t.joined, 0);
  const nla = totals.reduce((a, t) => a + t.nla, 0);
  return (
    <section aria-label="Drops that went on sale" className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-wrap items-center gap-x-8 gap-y-3">
      <div>
        <h2 className="font-semibold text-slate-800">Drops that went on sale, last 24 hours</h2>
        <p className="text-xs text-slate-500 mt-0.5">Held drops and price cuts that passed their hold and joined the CSV. Every one is kept.</p>
      </div>
      <p className="text-sm text-slate-700"><span className="text-2xl font-semibold text-slate-900 tabular-nums">{joined}</span> went on sale{nla > 0 && <> · <span className="text-rose-700 font-medium">{nla} NLA</span></>}</p>
      {totals.length > 0 && <p className="text-xs text-slate-500">{totals.map((t) => `${REASON[t.reason] ?? t.reason} ${t.joined}`).join(' · ')}</p>}
      <Link href="/dashboard/scorecard/orders?tab=drops" className="ml-auto px-3 py-1.5 rounded-lg text-sm font-medium bg-purple-600 text-white hover:bg-purple-700">See the full list →</Link>
    </section>
  );
}
