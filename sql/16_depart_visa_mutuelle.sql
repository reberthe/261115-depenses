-- 16 : achats Visa d'avant le départ, et remboursement reçu au vrai montant. Rejouable.
-- À lancer après tous les autres (01 → 15).
-- Pas "security definer" : tout tourne avec les droits de la personne connectée (RLS : membres seulement).

-- 1. Un montant de départ peut être sur une carte (achats Visa faits avant le départ, pas encore débités).
--    Il va alors sur un relevé précis, sans personne ni catégorie.
alter table public.operations drop constraint if exists operation_coherente;
alter table public.operations add constraint operation_coherente check (
  case type
    -- Onglet Dépenses : payé par un compte/une poche OU une carte, pour une personne OU une catégorie
    when 'depense' then num_nonnulls(compte_id, carte_id) = 1
      and num_nonnulls(personne_id, categorie_id) = 1 and source_id is null
    -- Onglet Rentrées : arrive sur un compte, avec une source ou une note (rentrée ponctuelle)
    when 'rentree' then compte_id is not null and carte_id is null and montant > 0
      and personne_id is null and categorie_id is null and num_nonnulls(source_id, note) >= 1
    -- Virement ou retrait : deux lignes liées par le même groupe
    when 'virement' then compte_id is not null and carte_id is null and groupe is not null
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    when 'retrait' then compte_id is not null and carte_id is null and groupe is not null
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    -- Fixe payé : toujours lié à sa case de la grille, payé par un compte OU une carte
    when 'fixe' then num_nonnulls(compte_id, carte_id) = 1 and charge_mois_id is not null and montant < 0
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    -- Débit du relevé Visa sur le compte
    when 'debit_visa' then compte_id is not null and carte_id is not null and releve is not null and montant < 0
      and num_nonnulls(personne_id, categorie_id, source_id) = 0
    -- Argent de poche versé dans une enveloppe (aucun compte ne bouge)
    when 'versement' then personne_id is not null and compte_id is null and carte_id is null and montant > 0
      and num_nonnulls(categorie_id, source_id) = 0
    -- Montant de départ sur une carte : achats pas encore débités, sur un relevé précis
    when 'depart' then num_nonnulls(compte_id, personne_id, carte_id) = 1
      and (carte_id is null or (releve is not null and montant < 0))
      and num_nonnulls(categorie_id, source_id) = 0
    -- Ajustement : sur un compte OU une personne
    else num_nonnulls(compte_id, personne_id) = 1 and carte_id is null
      and num_nonnulls(categorie_id, source_id) = 0
  end
);

-- Le relevé d'un départ sur carte est donné tel quel (il n'est pas recalculé d'après la date)
create or replace function prive.remplir_releve() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_mode text;
  v_jour_fin smallint;
begin
  if new.type = 'depart' and new.carte_id is not null then
    return new;
  end if;
  if new.type not in ('depense', 'fixe') or new.carte_id is null then
    if new.type <> 'debit_visa' then new.releve := null; end if;
    return new;
  end if;
  select c.mode, c.jour_fin into v_mode, v_jour_fin from public.cartes c where c.id = new.carte_id;
  if v_mode = 'differe' then
    new.releve := null;
  elsif new.releve is null
     or (tg_op = 'UPDATE' and (new.date <> old.date or new.carte_id <> old.carte_id)
         and new.releve is not distinct from old.releve) then
    new.releve := case when extract(day from new.date) <= v_jour_fin
                       then date_trunc('month', new.date)::date
                       else (date_trunc('month', new.date) + interval '1 month')::date end;
  end if;
  return new;
end;
$$;

-- Les relevés Visa comptent aussi ces achats d'avant le départ (même vue que le script 03, un type de plus)
create or replace view public.v_releves_visa with (security_invoker = true) as
with cartes_r as (
  select c.id, c.nom, c.jour_fin, c.compte_debit_id,
         case when extract(day from prive.aujourdhui()) <= c.jour_fin
              then date_trunc('month', prive.aujourdhui())::date
              else (date_trunc('month', prive.aujourdhui()) + interval '1 month')::date end as releve_en_cours
  from public.cartes c where c.mode = 'releve'
),
achats as (
  select o.carte_id, o.releve, sum(-o.montant)::bigint as total, count(*)::int as nb
  from public.operations o
  where o.type in ('depense', 'fixe', 'depart') and o.releve is not null and o.statut = 'confirme'
  group by o.carte_id, o.releve
)
select c.id as carte_id, c.nom as carte, c.compte_debit_id, a.releve, a.total, a.nb,
       ((a.releve - interval '1 month')::date + c.jour_fin) as du,
       (a.releve + c.jour_fin - 1) as au,
       d.id as debit_id, d.statut as debit_statut, -d.montant as debit_montant, d.date as debit_date,
       case when d.statut = 'confirme' then 'debite'
            when a.releve = c.releve_en_cours then 'en_cours'
            when a.releve < c.releve_en_cours then 'a_debiter'
            else 'futur' end as etat
from cartes_r c
join achats a on a.carte_id = c.id
left join public.operations d on d.type = 'debit_visa' and d.carte_id = c.id and d.releve = a.releve;

-- 2. Montants de départ (scripts 10 et 13) + achats Visa d'avant le départ.
--   p_visa : [{"carte_id": 1, "releve": "2026-11-01", "montant": 45000}, …]  (montant = total des achats, 0 = effacer)
--            null = ne pas toucher aux cartes.
drop function if exists public.enregistrer_departs(jsonb, jsonb, bigint);
create or replace function public.enregistrer_departs(p_comptes jsonb, p_personnes jsonb, p_reserve bigint,
                                                      p_visa jsonb default null)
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

  for r in select * from jsonb_to_recordset(coalesce(p_visa, '[]')) as x(carte_id bigint, releve date, montant bigint) loop
    if r.montant is null or r.montant < 0 or r.montant > 100000000 then
      raise exception 'Montant Visa invalide';
    end if;
    if r.releve is null or extract(day from r.releve) <> 1 then
      raise exception 'Relevé Visa invalide';
    end if;
    if not exists (select 1 from public.cartes c where c.id = r.carte_id and c.mode = 'releve') then
      raise exception 'Carte introuvable';
    end if;
    delete from public.operations where type = 'depart' and carte_id = r.carte_id and releve = r.releve;
    if r.montant > 0 then
      insert into public.operations (date, montant, type, carte_id, releve, note)
      values (v_date, -r.montant, 'depart', r.carte_id, r.releve, 'Achats avant le départ');
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.enregistrer_departs(jsonb, jsonb, bigint, jsonb) from public, anon;
grant execute on function public.enregistrer_departs(jsonb, jsonb, bigint, jsonb) to authenticated;

-- 3. Remboursement reçu (script 04) : au vrai montant (la mutuelle rend parfois moins). null = le montant attendu.
drop function if exists public.recevoir_remboursement(bigint, bigint, date);
create or replace function public.recevoir_remboursement(p_id bigint, p_compte_id bigint, p_date date default null,
                                                         p_montant bigint default null)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_libelle text;
  v_attendu bigint;
  v_operation bigint;
  v_date date := coalesce(p_date, prive.aujourdhui());
begin
  select r.libelle, r.montant into v_libelle, v_attendu
  from public.remboursements r where r.id = p_id and r.recu_le is null;
  if v_libelle is null then
    raise exception 'Remboursement introuvable ou déjà reçu';
  end if;
  if p_montant is not null and (p_montant <= 0 or p_montant > 100000000) then
    raise exception 'Montant invalide';
  end if;
  insert into public.operations (date, montant, type, compte_id, note)
  values (v_date, coalesce(p_montant, v_attendu), 'rentree', p_compte_id, v_libelle)
  returning id into v_operation;
  update public.remboursements set recu_le = v_date, operation_id = v_operation where id = p_id;
  return v_operation;
end;
$$;

revoke all on function public.recevoir_remboursement(bigint, bigint, date, bigint) from public, anon;
grant execute on function public.recevoir_remboursement(bigint, bigint, date, bigint) to authenticated;

-- Vérification
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('enregistrer_departs', 'recevoir_remboursement')) as fonctions,
  (select count(*) from public.operations where type = 'depart' and carte_id is not null) as departs_visa;
