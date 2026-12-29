-- Migration 007: lead follow-up tracking (additive only).
-- Run in: Supabase > SQL Editor > New Query.
--
-- Replaces the unused 004. No existing lead is changed beyond the new columns.
-- Rules for how these are used live in lib/lead-followup.ts.

alter table leads add column if not exists followup_step  int not null default 0;
alter table leads add column if not exists followup_at    timestamptz;
alter table leads add column if not exists followup_state text not null default 'active'
  check (followup_state in ('active', 'replied', 'waiting'));
alter table leads add column if not exists followup_on    date;

-- The on/off switch for the 7am email, on the Automations page.
insert into automations (key, label, enabled) values
  ('lead_followup', 'Daily lead follow-up list', true)
on conflict (key) do nothing;

-- Tell the API layer about the new columns right away.
notify pgrst, 'reload schema';
