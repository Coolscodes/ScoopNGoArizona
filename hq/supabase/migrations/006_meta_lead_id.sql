-- Migration 006: Meta lead id on leads (additive only).
-- Run in: Supabase > SQL Editor > New Query, BEFORE deploying /api/leads/meta.
--
-- Zapier and Make retry on any hiccup, so the same Meta lead can arrive twice,
-- sometimes at the same instant. The unique index makes the second copy
-- impossible. Website leads leave the column null, and nulls never collide.

alter table leads add column if not exists meta_lead_id text;
create unique index if not exists leads_meta_lead_id_key on leads (meta_lead_id);

-- Tell the API layer about the new column right away.
notify pgrst, 'reload schema';
