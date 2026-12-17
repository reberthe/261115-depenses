-- 19 : don régulier à la charge d'un carnet de dettes (ex. chaque mois, Annette doit 15 € de plus à Régine). Rejouable.
-- À lancer après tous les autres (01 → 18).
-- Aucun argent n'arrive : le 1er du mois, +montant dans l'enveloppe de la personne,
-- et le carnet doit autant de plus. Deux lignes liées par le même groupe, sans compte.
-- L'argent libre ne bouge pas (la dette compte dans « Ce qu'on a », l'enveloppe dans « Déjà promis »).

-- 1. Un don vient d'un compte (argent reçu) OU d'un carnet (dette qui augmente)
alter table public.dons_reguliers alter column compte_id drop not null;
alter table public.dons_reguliers add column if not exists carnet_id bigint references public.personnes (id);
alter table public.dons_reguliers drop constraint if exists don_compte_ou_carnet;
alter table public.dons_reguliers add constraint don_compte_ou_carnet
  check (num_nonnulls(compte_id, carnet_id) = 1 and (carnet_id is null or carnet_id <> personne_id));
grant insert (carnet_id) on public.dons_reguliers to authenticated;

-- 2. -- Automatismes (comme les scripts 14 et 17) + les dons réguliers à la charge d'un carnet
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

  -- 4a. Dons réguliers reçus sur un compte : le 1er de chaque mois, dans l'enveloppe et sur le compte (jamais avant le départ)
  with candidats as (
    select m.mois, d.montant, d.personne_id, d.compte_id, d.note,
           'don:' || d.id || ':' || to_char(m.mois, 'YYYY-MM') as cle
    from public.dons_reguliers d
    join public.v_mois m on m.mois >= d.a_partir_de and m.mois <= v_mois_courant
     and m.mois >= date_trunc('month', v_depart) and (d.fin is null or m.mois <= d.fin)
    where d.compte_id is not null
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

  -- 4b. Dons réguliers à la charge d'un carnet (script 19) : aucun argent ne bouge.
  --     Deux lignes liées (même groupe) : + dans l'enveloppe de la personne, et le carnet doit autant de plus.
  with candidats as materialized (
    select m.mois, d.montant, d.personne_id, d.carnet_id, d.note, gen_random_uuid() as groupe,
           'don:' || d.id || ':' || to_char(m.mois, 'YYYY-MM') as cle
    from public.dons_reguliers d
    join public.v_mois m on m.mois >= d.a_partir_de and m.mois <= v_mois_courant
     and m.mois >= date_trunc('month', v_depart) and (d.fin is null or m.mois <= d.fin)
    where d.carnet_id is not null
  ),
  nouvelles as materialized (
    insert into public.automatismes (cle) select cle from candidats
    on conflict (cle) do nothing returning cle
  ),
  pour_la_personne as (
    insert into public.operations (date, montant, type, personne_id, groupe, auto_cle, note)
    select c.mois, c.montant, 'versement', c.personne_id, c.groupe, c.cle, c.note
    from candidats c join nouvelles n on n.cle = c.cle
    returning 1
  )
  insert into public.operations (date, montant, type, personne_id, groupe, auto_cle, note)
  select c.mois, -c.montant, 'ajustement', c.carnet_id, c.groupe, c.cle || ':carnet', c.note
  from candidats c join nouvelles n on n.cle = c.cle;
  get diagnostics v_n = row_count;
  v_total := v_total + 2 * v_n;

  return v_total;
end;
$$;

revoke all on function public.creer_automatismes() from public, anon;
grant execute on function public.creer_automatismes() to authenticated;

-- Vérification
select (select count(*) from public.dons_reguliers where carnet_id is not null) as dons_carnet,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dons_reguliers' and column_name = 'carnet_id') as colonne_carnet;
