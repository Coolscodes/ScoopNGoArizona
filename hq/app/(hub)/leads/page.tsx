import { PageHeader } from '@/components/ui';
import { FollowupToday } from '@/components/leads/FollowupToday';
import { LeadsInbox } from '@/components/leads/LeadsInbox';
import { withoutClients } from '@/lib/client-texts';
import { supabaseServer } from '@/lib/supabase';
import type { Customer, Lead } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function getLeads(): Promise<Lead[]> {
  try {
    const { data } = await supabaseServer()
      .from('leads')
      .select('*')
      .order('created_at', { ascending: false });
    return (data ?? []) as Lead[];
  } catch {
    return [];
  }
}

async function getClients(): Promise<Pick<Customer, 'phone' | 'active' | 'stripe_payment_method_id'>[]> {
  try {
    const { data } = await supabaseServer().from('customers').select('phone, active, stripe_payment_method_id');
    return data ?? [];
  } catch {
    return [];
  }
}

export default async function LeadsPage() {
  const [leads, clients] = await Promise.all([getLeads(), getClients()]);
  const newCount = leads.filter((l) => l.status === 'new').length;
  return (
    <div>
      <PageHeader
        title="Requests"
        subtitle={`${newCount} new · ${leads.length} total`}
      />
      <FollowupToday leads={withoutClients(leads, clients)} />
      <LeadsInbox leads={leads} />
    </div>
  );
}
