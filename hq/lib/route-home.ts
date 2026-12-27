// Where the route starts and ends. Server-only.
// Kept in the database, never in the code, because the repo is public. It sits
// in the automations table as a system row, the same way cron_heartbeat does.
import { supabaseServer } from './supabase';

export const ROUTE_HOME_KEY = 'route_home';

export async function getRouteHome(): Promise<string | null> {
  const { data, error } = await supabaseServer()
    .from('automations')
    .select('config')
    .eq('key', ROUTE_HOME_KEY)
    .maybeSingle();
  if (error) throw error;
  const address = (data as { config?: { address?: unknown } } | null)?.config?.address;
  return typeof address === 'string' && address.trim() ? address : null;
}

export async function saveRouteHome(address: string): Promise<void> {
  const { error } = await supabaseServer()
    .from('automations')
    .upsert(
      { key: ROUTE_HOME_KEY, label: 'Route start and end (system)', enabled: false, config: { address } },
      { onConflict: 'key' }
    );
  if (error) throw error;
}
