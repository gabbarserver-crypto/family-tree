-- Invitation card kab bheja gaya. Supabase SQL Editor mein ek baar chalayein.
alter table public.private_invitation_guests add column if not exists sent_at timestamptz;
