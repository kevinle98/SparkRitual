-- Manual deck brackets: an owner can set a deck's Commander bracket (1-5) instead of using the estimate,
-- e.g. a cEDH list, or a Bracket 3 deck with no Game Changers. Null means "use the estimate".
-- Run once in the Supabase SQL editor after 002_profile_pages.sql, before deploying the app version
-- that sends the bracket (saving a deck with a manual bracket fails until this column exists).
-- (supabase-schema.sql already includes this for new projects.)

alter table public.decks add column if not exists bracket smallint check (bracket between 1 and 5);

-- Shared decks and public profiles return the bracket too.
create or replace function public.get_deck(p_id text)
returns json language sql security definer set search_path = public stable as $$
  select json_build_object(
    'id', d.id, 'name', d.name, 'description', d.description,
    'visibility', d.visibility, 'commanders', d.commanders, 'cards', d.cards, 'sort', d.sort,
    'bracket', d.bracket,
    'owner', p.display_name, 'owner_id', d.owner_id, 'updated_at', d.updated_at)
  from public.decks d join public.profiles p on p.id = d.owner_id
  where d.id = p_id
    and (d.owner_id = auth.uid() or (d.visibility <> 'private' and p.decks_visible));
$$;

create or replace function public.get_profile_decks(p_name text)
returns json language sql security definer set search_path = public stable as $$
  select json_build_object(
    'owner', p.display_name,
    'owner_id', p.id,
    'decks', coalesce((
      select json_agg(json_build_object(
        'id', d.id, 'name', d.name, 'description', d.description, 'visibility', d.visibility,
        'commanders', d.commanders, 'cards', d.cards, 'sort', d.sort, 'bracket', d.bracket,
        'updated_at', d.updated_at))
      from public.decks d
      where d.owner_id = p.id and d.visibility in ('unlisted', 'public')
    ), '[]'::json))
  from public.profiles p
  where lower(p.display_name) = lower(p_name) and p.decks_visible;
$$;
