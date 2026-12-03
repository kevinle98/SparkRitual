-- Hardening: rules the app already follows, enforced by the database too, so nobody can bypass them by
-- calling the Supabase API directly with the public anon key.
-- Run once in the Supabase SQL editor after 003_deck_bracket.sql.
-- (supabase-schema.sql already includes this for new projects.)

-- 1. Display names: letters, numbers and underscores only (the app's rule). Without this, someone could
--    set a name containing HTML or look-alike characters through the API.
--    If this step fails, an existing name breaks the rule; find it with
--      select id, display_name from public.profiles where display_name !~ '^[A-Za-z0-9_]{2,32}$';
--    rename it, and run this file again.
alter table public.profiles drop constraint if exists profiles_display_name_chars;
alter table public.profiles add constraint profiles_display_name_chars
  check (display_name ~ '^[A-Za-z0-9_]{2,32}$');

-- 2. Deck size caps, so one account can't fill the database. A full 100-card deck is ~5 KB of card ids,
--    so 64 KB / 4 KB leave lots of room for any real deck.
alter table public.decks drop constraint if exists decks_cards_size;
alter table public.decks add constraint decks_cards_size check (pg_column_size(cards) <= 65536);
alter table public.decks drop constraint if exists decks_commanders_size;
alter table public.decks add constraint decks_commanders_size check (pg_column_size(commanders) <= 4096);

-- 3. At most 500 decks per account. The app saves with an upsert, which fires insert triggers even when
--    it ends up updating an existing deck, so existing decks are let through (editing never hits the cap).
create or replace function public.limit_decks_per_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.decks where id = new.id) then return new; end if;
  if (select count(*) from public.decks where owner_id = new.owner_id) >= 500 then
    raise exception 'Deck limit reached (500 decks per account).';
  end if;
  return new;
end $$;
drop trigger if exists decks_per_owner_limit on public.decks;
create trigger decks_per_owner_limit before insert on public.decks
  for each row execute function public.limit_decks_per_owner();
