-- 15 : payer une charge en plusieurs fois dans le mois. Rejouable.
-- Demande les scripts 03, 13 et 14 (colonne charges.en_plusieurs_fois).
-- Pas "security definer" : tout tourne avec les droits de la personne connectée (RLS : membres seulement).
--
-- Une charge « payée en plusieurs fois » :
--   - chaque paiement est une ligne du compte (type 'fixe') liée à la case du mois, qui reste « mise de côté » ;
--   - la réserve garde seulement le reste (prévu − déjà payé) ;
--   - charge prélevée chaque mois : quand le total atteint le prévu, la case passe « payé » toute seule ;
--   - « Terminer le mois » passe la case « payé » au total déjà payé (le reste retourne dans l'argent libre,
--     ou, pour une annuelle / « quand il faut », la facture est close) ;
--   - supprimer un paiement remet la case « mise de côté ».
-- Chaque paiement peut avoir une note (ex. « anniversaire » pour les cadeaux), gardée sur la ligne du compte
-- après le nom de la charge : « Cadeaux · anniversaire » (100 caractères au plus).

-- 0. Les anciennes versions sans note sont remplacées (sinon l'appli ne saurait pas laquelle appeler)
drop function if exists public.payer_partie(bigint, date, bigint, date, bigint, bigint);
drop function if exists public.payer_charge(bigint, date, bigint, date);

-- 1. Plusieurs lignes du compte peuvent maintenant être liées à la même case
do $$
declare v_nom text;
begin
  select c.conname into v_nom from pg_constraint c
  where c.conrelid = 'public.operations'::regclass and c.contype = 'u'
    and c.conkey = array[(select a.attnum from pg_attribute a
                          where a.attrelid = 'public.operations'::regclass and a.attname = 'charge_mois_id')]::smallint[];
  if v_nom is not null then
    execute format('alter table public.operations drop constraint %I', v_nom);
  end if;
end $$;
create index if not exists operations_charge_mois on public.operations (charge_mois_id);

-- 2. Ce qui est déjà payé dans une case (une ligne par case qui a au moins un paiement),
--    avec les notes des paiements (celles qui ne sont pas juste le nom de la charge)
create or replace view public.v_parties_charges with (security_invoker = true) as
select cm.id as charge_mois_id, cm.charge_id, cm.mois, cm.etat,
       sum(-o.montant)::bigint as paye, count(*)::integer as nombre, max(o.date) as derniere_date,
       string_agg(substr(o.note, length(ch.nom) + 4), ' · ' order by o.date, o.id)
         filter (where o.note like ch.nom || ' · %') as notes
from public.charges_mois cm
join public.charges ch on ch.id = cm.charge_id
join public.operations o on o.charge_mois_id = cm.id
group by cm.id, ch.nom;

revoke all on public.v_parties_charges from anon, authenticated;
grant select on public.v_parties_charges to authenticated;

-- 3. Payer une partie. Compte OU carte (null pour les deux = ceux de la charge). Note facultative.
-- Renvoie 'paye' si la case vient de passer « payé », sinon 'en_cours'.
create or replace function public.payer_partie(p_charge_id bigint, p_mois date, p_montant bigint, p_date date,
                                               p_compte_id bigint default null, p_carte_id bigint default null,
                                               p_note text default null)
returns text
language plpgsql set search_path = '' as $$
declare
  v_ch public.charges;
  v_mois date := date_trunc('month', p_mois)::date;
  v_case public.charges_mois;
  v_compte bigint := p_compte_id;
  v_carte bigint := p_carte_id;
  v_paye bigint;
begin
  if p_montant is null or p_montant <= 0 or p_montant > 100000000 then
    raise exception 'Montant invalide';
  end if;
  if length(trim(p_note)) > 100 then
    raise exception 'Note trop longue (100 caractères au plus)';
  end if;
  if p_date is null then
    raise exception 'Date manquante';
  end if;
  select * into v_ch from public.charges where id = p_charge_id;
  if v_ch.id is null then
    raise exception 'Charge introuvable';
  end if;
  if v_compte is null and v_carte is null then
    v_compte := v_ch.compte_id;
    v_carte := v_ch.carte_id;
  end if;

  -- La case du mois existe (au montant prévu) et n'est pas encore payée
  insert into public.charges_mois (charge_id, mois, montant, etat)
  values (p_charge_id, v_mois, public.prevu_du_mois(p_charge_id, v_mois), 'cote')
  on conflict (charge_id, mois) do nothing;
  select * into v_case from public.charges_mois where charge_id = p_charge_id and mois = v_mois;
  if v_case.etat = 'paye' then
    raise exception 'Ce mois est déjà payé';
  end if;

  insert into public.operations (date, montant, type, compte_id, carte_id, charge_mois_id, note)
  values (p_date, -p_montant, 'fixe', v_compte, v_carte, v_case.id, v_ch.nom || coalesce(' · ' || nullif(trim(p_note), ''), ''));

  -- Prélevée chaque mois : payée quand le total atteint le prévu
  select sum(-o.montant) into v_paye from public.operations o where o.charge_mois_id = v_case.id;
  if v_ch.echeance_type = 'jour' and v_paye >= v_case.montant then
    update public.charges_mois set etat = 'paye', montant = v_paye,
      date_paiement = (select max(o.date) from public.operations o where o.charge_mois_id = v_case.id)
    where id = v_case.id;
    return 'paye';
  end if;
  return 'en_cours';
end;
$$;

revoke all on function public.payer_partie(bigint, date, bigint, date, bigint, bigint, text) from public, anon;
grant execute on function public.payer_partie(bigint, date, bigint, date, bigint, bigint, text) to authenticated;

-- 4. Terminer le mois : la case passe « payé » au total déjà payé
create or replace function public.terminer_mois(p_charge_id bigint, p_mois date)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_case bigint;
  v_paye bigint;
begin
  select cm.id into v_case from public.charges_mois cm
  where cm.charge_id = p_charge_id and cm.mois = date_trunc('month', p_mois)::date and cm.etat = 'cote';
  select sum(-o.montant) into v_paye from public.operations o where o.charge_mois_id = v_case;
  if v_case is null or v_paye is null then
    raise exception 'Rien n''a encore été payé ce mois-ci';
  end if;
  update public.charges_mois set etat = 'paye', montant = v_paye,
    date_paiement = (select max(o.date) from public.operations o where o.charge_mois_id = v_case)
  where id = v_case;
  return v_paye;
end;
$$;

revoke all on function public.terminer_mois(bigint, date) from public, anon;
grant execute on function public.terminer_mois(bigint, date) to authenticated;

-- 5. Supprimer un paiement : la case redevient « mise de côté » (au montant prévu)
create or replace function public.supprimer_partie(p_operation_id bigint)
returns void
language plpgsql set search_path = '' as $$
declare v_case public.charges_mois;
begin
  select cm.* into v_case from public.operations o
  join public.charges_mois cm on cm.id = o.charge_mois_id
  where o.id = p_operation_id and o.type = 'fixe';
  if v_case.id is null then
    raise exception 'Paiement introuvable';
  end if;
  delete from public.operations where id = p_operation_id;
  update public.charges_mois set etat = 'cote', date_paiement = null,
    montant = public.prevu_du_mois(v_case.charge_id, v_case.mois)
  where id = v_case.id;
  -- Plus aucun paiement et montant prévu : la case n'a plus besoin d'exister
  delete from public.charges_mois cm where cm.id = v_case.id
    and not exists (select 1 from public.operations o where o.charge_mois_id = v_case.id);
end;
$$;

revoke all on function public.supprimer_partie(bigint) from public, anon;
grant execute on function public.supprimer_partie(bigint) to authenticated;

-- 6. Payer en une fois (script 04) : refusé s'il y a déjà des paiements partiels ce mois-ci. Note facultative.
create or replace function public.payer_charge(p_charge_id bigint, p_mois date, p_montant bigint,
                                               p_date date default null, p_note text default null)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_compte bigint;
  v_carte bigint;
  v_nom text;
  v_case bigint;
  v_operation bigint;
  v_date date := coalesce(p_date, prive.aujourdhui());
begin
  if p_montant is null or p_montant <= 0 then
    raise exception 'Montant invalide';
  end if;
  if length(trim(p_note)) > 100 then
    raise exception 'Note trop longue (100 caractères au plus)';
  end if;
  select ch.compte_id, ch.carte_id, ch.nom into v_compte, v_carte, v_nom
  from public.charges ch where ch.id = p_charge_id;
  if v_nom is null then
    raise exception 'Charge introuvable';
  end if;
  if exists (select 1 from public.operations o join public.charges_mois cm on cm.id = o.charge_mois_id
             where cm.charge_id = p_charge_id and cm.mois = date_trunc('month', p_mois)::date and cm.etat = 'cote') then
    raise exception 'Déjà payé en partie ce mois-ci : utilise « Payer une partie »';
  end if;

  insert into public.charges_mois (charge_id, mois, montant, etat, date_paiement)
  values (p_charge_id, date_trunc('month', p_mois)::date, p_montant, 'paye', v_date)
  on conflict (charge_id, mois) do update
    set montant = excluded.montant, etat = 'paye', date_paiement = excluded.date_paiement
    where public.charges_mois.etat = 'cote'
  returning id into v_case;
  if v_case is null then
    raise exception 'Ce mois est déjà payé';
  end if;

  insert into public.operations (date, montant, type, compte_id, carte_id, charge_mois_id, note)
  values (v_date, -p_montant, 'fixe', v_compte, v_carte, v_case, v_nom || coalesce(' · ' || nullif(trim(p_note), ''), ''))
  returning id into v_operation;
  return v_operation;
end;
$$;

revoke all on function public.payer_charge(bigint, date, bigint, date, text) from public, anon;
grant execute on function public.payer_charge(bigint, date, bigint, date, text) to authenticated;

-- 7. Corriger un paiement (script 07) : seulement s'il a été payé en une fois
create or replace function public.corriger_paiement(p_charge_id bigint, p_mois date, p_montant bigint, p_date date)
returns void
language plpgsql set search_path = '' as $$
declare v_case bigint;
begin
  if p_montant is null or p_montant <= 0 or p_montant > 100000000 then
    raise exception 'Montant invalide';
  end if;
  if p_date is null then
    raise exception 'Date manquante';
  end if;
  select cm.id into v_case from public.charges_mois cm
  where cm.charge_id = p_charge_id and cm.mois = date_trunc('month', p_mois)::date and cm.etat = 'paye';
  if v_case is null then
    raise exception 'Ce mois n''est pas payé';
  end if;
  if (select count(*) from public.operations o where o.charge_mois_id = v_case) > 1 then
    raise exception 'Payé en plusieurs fois : supprime le paiement à corriger et refais-le';
  end if;
  update public.charges_mois set montant = p_montant, date_paiement = p_date where id = v_case;
  update public.operations set montant = -p_montant, date = p_date where charge_mois_id = v_case;
end;
$$;

revoke all on function public.corriger_paiement(bigint, date, bigint, date) from public, anon;
grant execute on function public.corriger_paiement(bigint, date, bigint, date) to authenticated;

-- 8. Montant d'un seul mois (script 07) : « revenir au prévu » ne supprime jamais une case qui a des paiements
create or replace function public.changer_mois(p_charge_id bigint, p_mois date, p_montant bigint)
returns void
language plpgsql set search_path = '' as $$
declare v_mois date := date_trunc('month', p_mois)::date;
begin
  if p_montant is not null and (p_montant < 0 or p_montant > 100000000) then
    raise exception 'Montant invalide';
  end if;
  if public.prevu_du_mois(p_charge_id, v_mois) is null then
    raise exception 'Cette charge n''existe pas ce mois-là';
  end if;
  if exists (select 1 from public.charges_mois where charge_id = p_charge_id and mois = v_mois and etat = 'paye') then
    raise exception 'Ce mois est déjà payé : utilise « Corriger »';
  end if;
  if p_montant is null then
    if exists (select 1 from public.operations o join public.charges_mois cm on cm.id = o.charge_mois_id
               where cm.charge_id = p_charge_id and cm.mois = v_mois) then
      update public.charges_mois set montant = public.prevu_du_mois(p_charge_id, v_mois)
      where charge_id = p_charge_id and mois = v_mois;
    else
      delete from public.charges_mois where charge_id = p_charge_id and mois = v_mois;
    end if;
  else
    insert into public.charges_mois (charge_id, mois, montant, etat)
    values (p_charge_id, v_mois, p_montant, 'cote')
    on conflict (charge_id, mois) do update set montant = excluded.montant;
  end if;
end;
$$;

revoke all on function public.changer_mois(bigint, date, bigint) from public, anon;
grant execute on function public.changer_mois(bigint, date, bigint) to authenticated;

-- Vérification
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('payer_partie', 'terminer_mois', 'supprimer_partie')) as fonctions,
  (select count(*) from pg_constraint c where c.conrelid = 'public.operations'::regclass and c.contype = 'u'
     and c.conkey = array[(select a.attnum from pg_attribute a
                           where a.attrelid = 'public.operations'::regclass and a.attname = 'charge_mois_id')]::smallint[]) as ancienne_regle_unique,
  (select count(*) from public.charges where en_plusieurs_fois) as charges_en_plusieurs_fois;
