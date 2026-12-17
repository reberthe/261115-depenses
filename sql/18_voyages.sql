-- 18 : page Voyages (un voyage = des dépenses par catégorie : Transports, Hôtels, Bouffe…). Rejouable.
-- À lancer après tous les autres (01 → 17).
-- Une dépense de voyage est une ligne « depense » rattachée à un voyage et à une catégorie de voyage
-- (au lieu d'une personne ou d'une catégorie Maison) : le compte baisse comme d'habitude.
-- « Déjà payé » : une ligne « deja_paye » qui compte dans le voyage mais ne touche aucun compte.

-- 1. Les voyages et leurs catégories (la même liste pour tous les voyages)
create table if not exists public.voyages (
  id bigint generated always as identity primary key,
  nom text not null unique check (length(trim(nom)) between 1 and 60),
  debut date not null,
  fin date not null check (fin >= debut),
  cree_par uuid default auth.uid() references auth.users (id) on delete set null,
  cree_le timestamptz not null default now()
);

create table if not exists public.voyage_categories (
  id bigint generated always as identity primary key,
  nom text not null unique check (length(trim(nom)) between 1 and 40),
  ordre integer not null default 100
);
insert into public.voyage_categories (nom, ordre) values
  ('Transports', 1), ('Hôtels', 2), ('Bouffe', 3), ('Visites', 4), ('Souvenirs', 5), ('Cadeaux', 6), ('Divers', 7)
on conflict (nom) do nothing;

-- 2. Une ligne peut être rattachée à un voyage et à une catégorie de voyage
alter table public.operations add column if not exists voyage_id bigint references public.voyages (id);
alter table public.operations add column if not exists voyage_categorie_id bigint references public.voyage_categories (id);
create index if not exists operations_voyage on public.operations (voyage_id);

alter table public.operations drop constraint if exists operations_type_check;
alter table public.operations add constraint operations_type_check check (type in (
  'depense', 'rentree', 'virement', 'retrait', 'fixe', 'debit_visa', 'versement', 'depart', 'ajustement', 'deja_paye'));

-- Règles de chaque type de ligne (comme le script 16), avec les voyages
alter table public.operations drop constraint if exists operation_coherente;
alter table public.operations add constraint operation_coherente check (
  -- voyage et catégorie de voyage vont toujours ensemble, et seulement sur une dépense ou un « déjà payé »
  (voyage_id is null) = (voyage_categorie_id is null)
  and (voyage_id is null or type in ('depense', 'deja_paye'))
  and case type
    -- Onglet Dépenses : payé par un compte/une poche OU une carte,
    -- pour une personne OU une catégorie Maison OU un voyage
    when 'depense' then num_nonnulls(compte_id, carte_id) = 1
      and num_nonnulls(personne_id, categorie_id, voyage_id) = 1 and source_id is null
    -- Voyage : déjà payé ailleurs, ne touche aucun compte
    when 'deja_paye' then voyage_id is not null and montant <> 0
      and num_nonnulls(compte_id, carte_id, personne_id, categorie_id, source_id, charge_mois_id) = 0
    when 'rentree' then compte_id is not null and carte_id is null and montant > 0
      and personne_id is null and categorie_id is null and num_nonnulls(source_id, note) >= 1
    when 'virement' then compte_id is not null and carte_id is null and groupe is not null
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    when 'retrait' then compte_id is not null and carte_id is null and groupe is not null
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    when 'fixe' then num_nonnulls(compte_id, carte_id) = 1 and charge_mois_id is not null and montant < 0
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    when 'debit_visa' then compte_id is not null and carte_id is not null and releve is not null and montant < 0
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    when 'versement' then personne_id is not null and compte_id is null and carte_id is null and montant > 0
      and num_nonnulls(categorie_id, source_id) = 0
    when 'depart' then num_nonnulls(compte_id, personne_id, carte_id) = 1
      and (carte_id is null or (releve is not null and montant < 0))
      and num_nonnulls(categorie_id, source_id) = 0
    else num_nonnulls(compte_id, personne_id) = 1 and carte_id is null
      and num_nonnulls(categorie_id, source_id) = 0
  end
);

-- 3. Sécurité : membres seulement
do $$
declare t text;
begin
  foreach t in array array['voyages', 'voyage_categories'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "membres seulement" on public.%I', t);
    execute format('create policy "membres seulement" on public.%I for all to authenticated
                    using ((select prive.est_membre())) with check ((select prive.est_membre()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end;
$$;
grant insert (nom, debut, fin), update (nom, debut, fin), delete on public.voyages to authenticated;
grant insert (nom, ordre), update (nom, ordre) on public.voyage_categories to authenticated;
grant insert (voyage_id, voyage_categorie_id), update (voyage_id, voyage_categorie_id) on public.operations to authenticated;

-- Vérification
select (select count(*) from public.voyage_categories) as categories_de_voyage,
       (select count(*) from public.voyages) as voyages,
       (select relrowsecurity from pg_class where oid = 'public.voyages'::regclass) as rls_active;
