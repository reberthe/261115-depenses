-- 13 : réserve des fixes charge par charge. Rejouable.
-- Pas "security definer" : les fonctions tournent avec les droits de la personne connectée (RLS : membres seulement).
--
-- Réserve d'une charge = son départ et ses ajustements
--   + ce qui est « mis de côté » pour elle jusqu'au mois en cours
--   + le prévu du mois où une facture est payée (annuelle ou « quand il faut »)
--   − ses factures payées (annuelles ou « quand il faut »)
--   − les paiements partiels d'un mois pas encore fini (charge payée en plusieurs fois, script 15).
-- Demande d'avoir rejoué 03_calculs.sql avant (colonne « prevu » de v_charges_grille).
-- La réserve totale (v_reserve_fixes) ne change pas : c'est la somme des réserves des charges,
-- plus les ajustements liés à aucune charge (« non attribué »).

-- 1. Un ajustement de la réserve peut être lié à une charge
alter table public.reserve_ajustements add column if not exists charge_id bigint references public.charges (id);
create index if not exists reserve_ajustements_charge on public.reserve_ajustements (charge_id);

-- Un seul départ par charge (et un seul départ « non attribué », charge_id vide)
drop index if exists public.reserve_un_seul_depart;
create unique index if not exists reserve_un_depart_par_charge
  on public.reserve_ajustements (coalesce(charge_id, 0)) where type = 'depart';

grant insert (charge_id) on public.reserve_ajustements to authenticated;

-- 2. Réserve de chaque charge aujourd'hui
create or replace view public.v_reserve_charges with (security_invoker = true) as
select ch.id as charge_id, ch.nom, ch.groupe, ch.ordre, ch.echeance_type, ch.fin,
  (
      coalesce((select sum(r.montant) from public.reserve_ajustements r
                where r.charge_id = ch.id and r.date <= prive.aujourdhui()), 0)
    + coalesce((select sum(g.montant) from public.v_charges_grille g
                where g.charge_id = ch.id and g.etat = 'cote' and g.mois <= date_trunc('month', prive.aujourdhui())), 0)
    + coalesce((select sum(g.prevu) from public.v_charges_grille g
                where g.charge_id = ch.id and g.etat = 'paye' and g.echeance_type <> 'jour'
                  and g.mois <= date_trunc('month', prive.aujourdhui())), 0)
    - coalesce((select sum(g.montant) from public.v_charges_grille g
                where g.charge_id = ch.id and g.etat = 'paye' and g.echeance_type <> 'jour'
                  and g.date_paiement <= prive.aujourdhui()), 0)
    - coalesce((select sum(-o.montant) from public.operations o
                join public.charges_mois cm on cm.id = o.charge_mois_id
                where cm.charge_id = ch.id and cm.etat = 'cote'
                  and cm.mois <= date_trunc('month', prive.aujourdhui()) and o.date <= prive.aujourdhui()), 0)
  )::bigint as reserve
from public.charges ch;

revoke all on public.v_reserve_charges from anon, authenticated;
grant select on public.v_reserve_charges to authenticated;

-- 3. Réserve de départ de chaque charge, toutes d'un coup (tout ou rien).
-- Datée de la VEILLE du départ, comme les autres montants de départ.
--   p_charges      : [{"id": 12, "montant": 44000}, …]  ce qui est déjà de côté pour chaque charge (0 = rien)
--                    Remplace TOUS les départs par charge : envoyer toutes les charges.
--   p_non_attribue : ancien total sans charge (null = ne pas y toucher, 0 = l'effacer)
-- Renvoie le nombre de lignes de départ.
create or replace function public.enregistrer_reserves_depart(p_charges jsonb, p_non_attribue bigint)
returns integer
language plpgsql set search_path = '' as $$
declare
  v_date date := (select p.date_depart - 1 from public.parametres p where p.id = 1);
  v_n integer := 0;
  r record;
begin
  if v_date is null then
    raise exception 'Date de départ introuvable';
  end if;
  if p_non_attribue is not null and (p_non_attribue < 0 or p_non_attribue > 100000000000) then
    raise exception 'Montant invalide';
  end if;

  delete from public.reserve_ajustements where type = 'depart' and charge_id is not null;
  for r in select * from jsonb_to_recordset(coalesce(p_charges, '[]')) as x(id bigint, montant bigint) loop
    if r.montant is null or r.montant < 0 or r.montant > 100000000000 then
      raise exception 'Montant invalide';
    end if;
    if r.montant > 0 then
      insert into public.reserve_ajustements (date, montant, type, charge_id, note)
      values (v_date, r.montant, 'depart', r.id, 'Réserve de départ');
      v_n := v_n + 1;
    end if;
  end loop;

  if p_non_attribue is not null then
    delete from public.reserve_ajustements where type = 'depart' and charge_id is null;
    if p_non_attribue > 0 then
      insert into public.reserve_ajustements (date, montant, type, note) values (v_date, p_non_attribue, 'depart', 'Réserve de départ');
      v_n := v_n + 1;
    end if;
  end if;
  return v_n;
end;
$$;

revoke all on function public.enregistrer_reserves_depart(jsonb, bigint) from public, anon;
grant execute on function public.enregistrer_reserves_depart(jsonb, bigint) to authenticated;

-- 4. Montants de départ (script 10) : la réserve n'y est plus tapée.
-- p_reserve null = ne pas toucher à la réserve ; et seul le départ « non attribué » est concerné
-- (les départs par charge ne sont plus effacés).
create or replace function public.enregistrer_departs(p_comptes jsonb, p_personnes jsonb, p_reserve bigint)
returns integer
language plpgsql set search_path = '' as $$
declare
  v_date date := (select p.date_depart - 1 from public.parametres p where p.id = 1);
  v_n integer := 0;
  r record;
begin
  if v_date is null then
    raise exception 'Date de départ introuvable';
  end if;
  if p_reserve is not null and (p_reserve < 0 or p_reserve > 100000000000) then
    raise exception 'Réserve invalide';
  end if;

  for r in select * from jsonb_to_recordset(coalesce(p_comptes, '[]')) as x(id bigint, montant bigint) loop
    delete from public.operations where type = 'depart' and compte_id = r.id;
    if r.montant <> 0 then
      insert into public.operations (date, montant, type, compte_id, note) values (v_date, r.montant, 'depart', r.id, 'Montant de départ');
      v_n := v_n + 1;
    end if;
  end loop;

  for r in select * from jsonb_to_recordset(coalesce(p_personnes, '[]')) as x(id bigint, montant bigint) loop
    delete from public.operations where type = 'depart' and personne_id = r.id;
    if r.montant <> 0 then
      insert into public.operations (date, montant, type, personne_id, note) values (v_date, r.montant, 'depart', r.id, 'Montant de départ');
      v_n := v_n + 1;
    end if;
  end loop;

  if p_reserve is not null then
    delete from public.reserve_ajustements where type = 'depart' and charge_id is null;
    if p_reserve > 0 then
      insert into public.reserve_ajustements (date, montant, type, note) values (v_date, p_reserve, 'depart', 'Réserve de départ');
      v_n := v_n + 1;
    end if;
  end if;
  return v_n;
end;
$$;

revoke all on function public.enregistrer_departs(jsonb, jsonb, bigint) from public, anon;
grant execute on function public.enregistrer_departs(jsonb, jsonb, bigint) to authenticated;

-- Vérification : la somme des réserves des charges + le non attribué = la réserve totale
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'enregistrer_reserves_depart') as fonction,
  (select reserve / 100.0 from public.v_reserve_fixes) as reserve_totale,
  (select coalesce(sum(reserve), 0) / 100.0 from public.v_reserve_charges) as somme_des_charges,
  (select coalesce(sum(montant), 0) / 100.0 from public.reserve_ajustements
   where charge_id is null and date <= prive.aujourdhui()) as non_attribue,
  (select reserve from public.v_reserve_fixes)
    = (select coalesce(sum(reserve), 0) from public.v_reserve_charges)
    + (select coalesce(sum(montant), 0) from public.reserve_ajustements where charge_id is null and date <= prive.aujourdhui())
    as total_identique;
