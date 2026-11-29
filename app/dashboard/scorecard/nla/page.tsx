import { redirect } from 'next/navigation';

/** The NLA analysis moved into Order analysis; old links land there. */
export default async function NlaRedirect({ searchParams }: { searchParams: Promise<{ period?: string; market?: string }> }) {
  const sp = await searchParams;
  const q = new URLSearchParams({ ...(sp.period ? { period: sp.period } : {}), ...(sp.market ? { market: sp.market } : {}) });
  redirect(`/dashboard/scorecard/orders?${q}`);
}
