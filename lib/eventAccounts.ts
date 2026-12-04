import { Purchase } from '@/models/purchaseModel';

// Which accounts bought tickets to an event, from the purchases already copied into the portal.
// Shared by the Orders page (/api/accounts/event-accounts) and the browser's side panel
// (/api/extension/orders) so both name the same accounts. The caller connects to the database.

function normalizeName(s: string): string {
  return s.toLowerCase().trim()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\b(at|versus|vs)\b/g, 'vs')
    .replace(/\s+/g, ' ').trim();
}

function coreWords(s: string): string[] {
  const noise = new Set(['the', 'and', 'tour', 'presents', 'featuring', 'feat', 'live', 'in', 'on', 'of', 'a', 'an', 'vs']);
  return normalizeName(s).split(' ').filter(w => w.length > 1 && !noise.has(w));
}

export type EventAccount = { email: string; tickets: number; orders: number; lastDate: Date | null; sections: string[] };

/** Accounts holding tickets to the event, most tickets first. `eventDate` narrows it to that day. */
export async function accountsForEvent(eventName: string, eventDate?: string | Date | null): Promise<EventAccount[]> {
  const eventNorm = normalizeName(eventName);
  const eventDay = eventDate ? new Date(eventDate).toISOString().slice(0, 10) : null;
  const words = coreWords(eventName);

  // Build query: try exact normalized name first, then fall back to core-word regex
  // Always filter by event day when available (same event name can have many dates)
  const baseDay = eventDay ? { eventDay } : {};

  // Strategy 1: exact normalized name match
  let query: Record<string, unknown> = { eventNameNorm: eventNorm, ...baseDay };
  let count = await Purchase.countDocuments(query);

  // Strategy 2: contains match (order name is shorter than purchase name or vice versa)
  if (count === 0) {
    const escaped = eventNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query = {
      $or: [
        { eventNameNorm: { $regex: escaped } },
        { eventNameNorm: { $regex: words.slice(0, 3).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') } },
      ],
      ...baseDay,
    };
    count = await Purchase.countDocuments(query);
  }

  // Strategy 3: if still nothing and we have a day, try just core words on that day
  if (count === 0 && eventDay && words.length >= 2) {
    const pattern = words.slice(0, 2).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    query = { eventNameNorm: { $regex: pattern }, eventDay };
    count = await Purchase.countDocuments(query);
  }

  // Fast aggregation: group by account
  const accounts: EventAccount[] = await Purchase.aggregate([
    { $match: query },
    {
      $group: {
        _id: { $toLower: '$accountUser' },
        email: { $first: '$accountUser' },
        tickets: { $sum: '$quantity' },
        orders: { $sum: 1 },
        lastDate: { $max: '$purchaseDate' },
        sections: { $addToSet: '$section' },
      },
    },
    { $sort: { tickets: -1 } },
    {
      $project: {
        _id: 0,
        email: 1,
        tickets: 1,
        orders: 1,
        lastDate: 1,
        sections: {
          $filter: { input: '$sections', cond: { $ne: ['$$this', null] } },
        },
      },
    },
  ]);

  return accounts;
}
