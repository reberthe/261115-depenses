-- 07 : modifier les charges fixes depuis l'appli (bouton ⋯, + Charge, Arrêter, Corriger).
-- Rejouable : uniquement des "create or replace" et des droits.
-- Chaque fonction fait tout ou rien. Elles ne sont pas "security definer" :
-- elles tournent avec les droits de la personne connectée, donc la RLS s'applique (un non-membre ne peut rien).

-- 1. Annuler un paiement : la case revient au prévu (avant, elle gardait le montant payé).
create or replace function public.annuler_paiement(p_charge_id bigint, p_mois date)
returns void
language plpgsql set search_path = '' as $$
declare v_case bigint;
begin
  select cm.id into v_case from public.charges_mois cm
  where cm.charge_id = p_charge_id and cm.mois = date_trunc('month', p_mois)::date and cm.etat = 'paye';
  if v_case is null then
    raise exception 'Ce mois n''est pas payé';
  end if;
  delete from public.operations o where o.charge_mois_id = v_case;
  delete from public.charges_mois where id = v_case;
end;
$$;

-- Outil commun : le montant prévu d'une charge pour un mois (null si la charge n'existe pas ce mois-là)
create or replace function public.prevu_du_mois(p_charge_id bigint, p_mois date)
returns bigint
language sql stable set search_path = '' as $$
  select cp.montant from public.charges_prevu cp
  join public.charges ch on ch.id = cp.charge_id
  where cp.charge_id = p_charge_id and cp.a_partir_de <= p_mois
    and (ch.fin is null or p_mois < ch.fin)
  order by cp.a_partir_de desc limit 1;
$$;

-- 2. Changer le prévu « à partir de ce mois » : vaut pour tous les mois suivants
--    (les changements déjà prévus plus tard sont remplacés ; les cases « ce mois seulement » restent).
create or replace function public.changer_prevu(p_charge_id bigint, p_mois date, p_montant bigint)
returns void
language plpgsql set search_path = '' as $$
declare v_mois date := date_trunc('month', p_mois)::date;
begin
  if p_montant is null or p_montant < 0 or p_montant > 100000000 then
    raise exception 'Montant invalide';
  end if;
  if public.prevu_du_mois(p_charge_id, v_mois) is null then
    raise exception 'Cette charge n''existe pas ce mois-là';
  end if;
  delete from public.charges_prevu where charge_id = p_charge_id and a_partir_de > v_mois;
  insert into public.charges_prevu (charge_id, a_partir_de, montant)
  values (p_charge_id, v_mois, p_montant)
  on conflict (charge_id, a_partir_de) do update set montant = excluded.montant;
end;
$$;

-- 3. Changer le montant de ce mois seulement (p_montant null = revenir au prévu)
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
    delete from public.charges_mois where charge_id = p_charge_id and mois = v_mois;
  else
    insert into public.charges_mois (charge_id, mois, montant, etat)
    values (p_charge_id, v_mois, p_montant, 'cote')
    on conflict (charge_id, mois) do update set montant = excluded.montant;
  end if;
end;
$$;

-- 4. Corriger un mois déjà payé : la case et la ligne du compte changent ensemble
--    (le relevé Visa est recalculé par la base si la date change).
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
  update public.charges_mois set montant = p_montant, date_paiement = p_date
  where charge_id = p_charge_id and mois = date_trunc('month', p_mois)::date and etat = 'paye'
  returning id into v_case;
  if v_case is null then
    raise exception 'Ce mois n''est pas payé';
  end if;
  update public.operations set montant = -p_montant, date = p_date where charge_mois_id = v_case;
end;
$$;

-- 5. Modifier une charge : nom, groupe, échéance, compte ou carte.
--    Passer vers ou depuis « prélevé chaque mois » est bloqué s'il y a déjà un paiement,
--    car la réserve compte différemment ces deux sortes de charges (le passé serait réécrit).
create or replace function public.modifier_charge(p_charge_id bigint, p_nom text, p_groupe text,
  p_type text, p_jour smallint, p_mois smallint, p_compte_id bigint, p_carte_id bigint)
returns void
language plpgsql set search_path = '' as $$
declare
  v_ancien public.charges;
  v_ordre integer;
begin
  select * into v_ancien from public.charges where id = p_charge_id;
  if v_ancien.id is null then
    raise exception 'Charge introuvable';
  end if;
  if (v_ancien.echeance_type = 'jour') <> (p_type = 'jour')
     and exists (select 1 from public.charges_mois where charge_id = p_charge_id and etat = 'paye') then
    raise exception 'Cette charge a déjà été payée : pour passer à « prélevé chaque mois » (ou l''inverse), arrête-la et crée-en une nouvelle';
  end if;
  -- Changement de groupe : la charge va à la fin de son nouveau groupe (les groupes restent d'un seul bloc)
  v_ordre := v_ancien.ordre;
  if trim(p_groupe) <> v_ancien.groupe then
    select coalesce(max(ordre), (select coalesce(max(ordre), 0) from public.charges)) + 1
      into v_ordre from public.charges where groupe = trim(p_groupe);
    update public.charges set ordre = ordre + 1 where ordre >= v_ordre; -- on fait de la place
  end if;
  update public.charges set
    nom = trim(p_nom), groupe = trim(p_groupe), ordre = v_ordre,
    echeance_type = p_type,
    echeance_jour = case when p_type = 'jour' then p_jour end,
    echeance_mois = case when p_type = 'mois' then p_mois end,
    compte_id = p_compte_id, carte_id = p_carte_id
  where id = p_charge_id;
end;
$$;

-- 6. Nouvelle charge, avec son prévu à partir d'un mois. Renvoie son numéro.
create or replace function public.creer_charge(p_nom text, p_groupe text, p_type text, p_jour smallint,
  p_mois smallint, p_compte_id bigint, p_carte_id bigint, p_montant bigint, p_a_partir_de date)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_id bigint;
  v_ordre integer;
begin
  if p_montant is null or p_montant < 0 or p_montant > 100000000 then
    raise exception 'Montant invalide';
  end if;
  -- À la fin de son groupe (on décale les charges des groupes suivants)
  select coalesce(max(ordre), (select coalesce(max(ordre), 0) from public.charges)) + 1
    into v_ordre from public.charges where groupe = trim(p_groupe);
  update public.charges set ordre = ordre + 1 where ordre >= v_ordre;
  insert into public.charges (nom, groupe, echeance_type, echeance_jour, echeance_mois, compte_id, carte_id, ordre)
  values (trim(p_nom), trim(p_groupe), p_type,
          case when p_type = 'jour' then p_jour end, case when p_type = 'mois' then p_mois end,
          p_compte_id, p_carte_id, v_ordre)
  returning id into v_id;
  insert into public.charges_prevu (charge_id, a_partir_de, montant)
  values (v_id, date_trunc('month', p_a_partir_de)::date, p_montant);
  return v_id;
end;
$$;

-- 7. Arrêter une charge : p_fin = premier mois où elle n'existe plus.
--    Refusé s'il reste un paiement à partir de ce mois (il faut d'abord l'annuler).
create or replace function public.arreter_charge(p_charge_id bigint, p_fin date)
returns void
language plpgsql set search_path = '' as $$
declare v_fin date := date_trunc('month', p_fin)::date;
begin
  if not exists (select 1 from public.charges where id = p_charge_id) then
    raise exception 'Charge introuvable';
  end if;
  if exists (select 1 from public.charges_mois where charge_id = p_charge_id and mois >= v_fin and etat = 'paye') then
    raise exception 'Cette charge est déjà payée en % ou après : annule d''abord ce paiement', to_char(v_fin, 'MM/YYYY');
  end if;
  delete from public.charges_mois where charge_id = p_charge_id and mois >= v_fin;
  update public.charges set fin = v_fin where id = p_charge_id;
end;
$$;

-- Droits : seulement les comptes connectés (et la RLS limite aux membres)
revoke all on function public.prevu_du_mois(bigint, date) from public, anon;
revoke all on function public.changer_prevu(bigint, date, bigint) from public, anon;
revoke all on function public.changer_mois(bigint, date, bigint) from public, anon;
revoke all on function public.corriger_paiement(bigint, date, bigint, date) from public, anon;
revoke all on function public.modifier_charge(bigint, text, text, text, smallint, smallint, bigint, bigint) from public, anon;
revoke all on function public.creer_charge(text, text, text, smallint, smallint, bigint, bigint, bigint, date) from public, anon;
revoke all on function public.arreter_charge(bigint, date) from public, anon;
grant execute on function public.prevu_du_mois(bigint, date) to authenticated;
grant execute on function public.changer_prevu(bigint, date, bigint) to authenticated;
grant execute on function public.changer_mois(bigint, date, bigint) to authenticated;
grant execute on function public.corriger_paiement(bigint, date, bigint, date) to authenticated;
grant execute on function public.modifier_charge(bigint, text, text, text, smallint, smallint, bigint, bigint) to authenticated;
grant execute on function public.creer_charge(text, text, text, smallint, smallint, bigint, bigint, bigint, date) to authenticated;
grant execute on function public.arreter_charge(bigint, date) to authenticated;

-- Supprimer une charge effacerait aussi ses paiements (et les lignes des comptes) : interdit, on l'arrête.
revoke delete on public.charges from authenticated;

-- Vérification : 7 fonctions, et plus de droit de suppression sur les charges
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('prevu_du_mois', 'changer_prevu', 'changer_mois',
     'corriger_paiement', 'modifier_charge', 'creer_charge', 'arreter_charge')) as fonctions,
  has_table_privilege('authenticated', 'public.charges', 'delete') as suppression_possible;
