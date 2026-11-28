import { listVenueRules, listVenues, upcomingEventsForRules } from '@/actions/venueExclusionActions';
import VenueRulesClient from './VenueRulesClient';

export const dynamic = 'force-dynamic';

export default async function VenueExclusionsPage() {
  const [rules, venues, events] = await Promise.all([listVenueRules(), listVenues(), upcomingEventsForRules()]);
  return <VenueRulesClient rules={rules} venues={venues} events={events} />;
}
