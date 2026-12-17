-- 17 : dons réguliers (ex. Annette donne 15 € par mois à Régine). Rejouable.
-- À lancer après tous les autres (01 → 16).
-- Chaque mois, le 1er, une rentrée arrive toute seule dans l'enveloppe de la personne et sur le compte choisi
-- (comme « + Rentrée » dans Dépenses). Le carnet du donneur ne bouge pas : c'est un don, pas un remboursement.

create table if not exists public.dons_reguliers (
  id bigint generated always as identity primary key,
  personne_id bigint not null references public.personnes (id),
  compte_id bigint not null references public.comptes (id),
  montant bigint not null check (montant between 1 and 100000000),
  note text not null check (length(trim(note)) between 1 and 100),
  a_partir_de date not null check (extract(day from a_partir_de) = 1),
  fin date check (fin is null or (extract(day from fin) = 1 and fin >= a_partir_de)), -- dernier mois versé
  cree_par uuid default auth.uid() references auth.users (id) on delete set null,
  cree_le timestamptz not null default now()
);

alter table public.dons_reguliers enable row level security;
drop policy if exists "membres seulement" on public.dons_reguliers;
create policy "membres seulement" on public.dons_reguliers for all to authenticated
  using ((select prive.est_membre())) with check ((select prive.est_membre()));
revoke all on public.dons_reguliers from anon, authenticated;
grant select on public.dons_reguliers to authenticated;
grant insert (personne_id, compte_id, montant, note, a_partir_de), update (fin) on public.dons_reguliers to authenticated;

-- Automatismes (comme le script 14) + les dons réguliers
create or replace function public.creer_automatismes()
returns integer
language plpgsql set search_path = '' as $$
declare
  v_aujourdhui date := prive.aujourdhui();
  v_mois_courant date := date_trunc('month', prive.aujourdhui())::date;
  v_depart date := (select p.date_depart from public.parametres p where p.id = 1);
  v_n integer;
  v_total integer := 0;
  v_case bigint;
  r record;
begin
  -- 1. Argent de poche
  with candidats as (
    select m.mois, mm.montant, p.id as personne_id,
           'versement:' || p.id || ':' || to_char(m.mois, 'YYYY-MM') as cle
    from public.personnes p
    join public.v_mois m on m.mois <= v_mois_courant
     and (p.debut is null or m.mois >= date_trunc('month', p.debut))
     and (p.fin is null or m.mois <= p.fin)
    join lateral (
      select x.montant from public.montants_mensuels x
      where x.personne_id = p.id and x.a_partir_de <= m.mois
      order by x.a_partir_de desc limit 1
    ) mm on mm.montant > 0
  ),
  nouvelles as (
    insert into public.automatismes (cle) select cle from candidats
    on conflict (cle) do nothing returning cle
  )
  insert into public.operations (date, montant, type, personne_id, auto_cle, note)
  select c.mois, c.montant, 'versement', c.personne_id, c.cle, 'Versement du 1er du mois'
  from candidats c join nouvelles n on n.cle = c.cle
  on conflict do nothing;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  -- 2. Débits Visa à confirmer pour les relevés clôturés
  insert into public.operations (date, montant, type, statut, compte_id, carte_id, releve, auto_cle, note)
  select (r2.releve + interval '1 month')::date, -r2.total, 'debit_visa', 'a_confirmer', r2.compte_debit_id,
         r2.carte_id, r2.releve, 'visa:' || r2.carte_id || ':' || to_char(r2.releve, 'YYYY-MM'),
         'Débit du relevé ' || r2.carte
  from public.v_releves_visa r2
  where r2.etat = 'a_debiter' and r2.debit_id is null and r2.total > 0
  on conflict do nothing;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  -- 3. Prélèvements du mois : « payé » tout seul, le jour du prélèvement (script 14)
  for r in
    select g.charge_id, g.nom, g.mois, g.montant, g.compte_id, g.carte_id, x.jour,
           'fixe:' || g.charge_id || ':' || to_char(g.mois, 'YYYY-MM') as cle
    from public.v_charges_grille g
    cross join lateral (
      select (g.mois + (least(g.echeance_jour,
                              extract(day from (g.mois + interval '1 month' - interval '1 day'))::integer) - 1))::date as jour
    ) x
    join public.charges ch on ch.id = g.charge_id and not ch.en_plusieurs_fois
    where g.echeance_type = 'jour' and g.echeance_jour is not null and g.etat = 'cote' and g.montant > 0
      and g.mois <= v_mois_courant and x.jour <= v_aujourdhui and x.jour >= v_depart
      and not exists (select 1 from public.operations o where o.charge_mois_id = g.charge_mois_id) -- déjà payé en partie
    order by x.jour, g.charge_id
  loop
    insert into public.automatismes (cle) values (r.cle) on conflict (cle) do nothing;
    if found then
      v_case := null;
      insert into public.charges_mois (charge_id, mois, montant, etat, date_paiement)
      values (r.charge_id, r.mois, r.montant, 'paye', r.jour)
      on conflict (charge_id, mois) do update
        set montant = excluded.montant, etat = 'paye', date_paiement = excluded.date_paiement
        where public.charges_mois.etat = 'cote'
      returning id into v_case;
      if v_case is not null then
        insert into public.operations (date, montant, type, compte_id, carte_id, charge_mois_id, auto_cle, note)
        values (r.jour, -r.montant, 'fixe', r.compte_id, r.carte_id, v_case, r.cle, r.nom);
        v_total := v_total + 1;
      end if;
    end if;
  end loop;

  -- 4. Dons réguliers : le 1er de chaque mois, dans l'enveloppe et sur le compte (jamais avant le départ)
  with candidats as (
    select m.mois, d.montant, d.personne_id, d.compte_id, d.note,
           'don:' || d.id || ':' || to_char(m.mois, 'YYYY-MM') as cle
    from public.dons_reguliers d
    join public.v_mois m on m.mois >= d.a_partir_de and m.mois <= v_mois_courant
     and m.mois >= date_trunc('month', v_depart) and (d.fin is null or m.mois <= d.fin)
  ),
  nouvelles as (
    insert into public.automatismes (cle) select cle from candidats
    on conflict (cle) do nothing returning cle
  )
  insert into public.operations (date, montant, type, personne_id, compte_id, auto_cle, note)
  select c.mois, c.montant, 'depense', c.personne_id, c.compte_id, c.cle, c.note
  from candidats c join nouvelles n on n.cle = c.cle
  on conflict do nothing;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  return v_total;
end;
$$;

revoke all on function public.creer_automatismes() from public, anon;
grant execute on function public.creer_automatismes() to authenticated;

-- Vérification
select (select count(*) from public.dons_reguliers) as dons_reguliers,
       (select relrowsecurity from pg_class where oid = 'public.dons_reguliers'::regclass) as rls_active;
