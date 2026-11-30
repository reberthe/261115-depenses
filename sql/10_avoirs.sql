-- 10 : onglet Avoirs, montants de départ. Rejouable.
-- Pas "security definer" : la fonction tourne avec les droits de la personne connectée (RLS : membres seulement).

-- Enregistre tous les montants de départ d'un coup (tout ou rien).
-- Ils sont datés de la VEILLE du départ (ex. 30/11 pour un départ le 1/12) : ce sont les soldes au matin
-- du premier jour. Ainsi ils comptent dès qu'on les tape, et apparaissent comme « report » du premier mois.
--   p_comptes   : [{"id": 1, "montant": 123456}, …]  solde de chaque compte, poche ou bon (négatif possible)
--   p_personnes : [{"id": 1, "montant": -35144}, …]  report de chaque enveloppe ou carnet de dettes
--                 (enveloppe : + il reste, − dépassé ; dette : − la personne te doit, + tu lui dois)
--   p_reserve   : réserve des fixes au départ (0 = aucune)
-- Un montant à 0 efface le départ de ce compte ou de cette personne. Renvoie le nombre de lignes de départ.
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
  if p_reserve is null or p_reserve < 0 or p_reserve > 100000000000 then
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

  delete from public.reserve_ajustements where type = 'depart';
  if p_reserve > 0 then
    insert into public.reserve_ajustements (date, montant, type, note) values (v_date, p_reserve, 'depart', 'Réserve de départ');
    v_n := v_n + 1;
  end if;
  return v_n;
end;
$$;

-- Départs déjà tapés avec l'ancienne version (datés du jour de départ) : ramenés à la veille
update public.operations o set date = p.date_depart - 1
from public.parametres p where p.id = 1 and o.type = 'depart' and o.date = p.date_depart;
update public.reserve_ajustements r set date = p.date_depart - 1
from public.parametres p where p.id = 1 and r.type = 'depart' and r.date = p.date_depart;

revoke all on function public.enregistrer_departs(jsonb, jsonb, bigint) from public, anon;
grant execute on function public.enregistrer_departs(jsonb, jsonb, bigint) to authenticated;

-- Vérification : la fonction existe, et où en sont les montants de départ
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'enregistrer_departs') as fonction,
  (select to_char(date_depart, 'DD/MM/YYYY') from public.parametres where id = 1) as date_depart,
  (select count(*) from public.operations where type = 'depart') as departs,
  (select string_agg(distinct to_char(date, 'DD/MM/YYYY'), ', ') from public.operations where type = 'depart') as dates_des_departs,
  (select coalesce(sum(montant), 0) / 100.0 from public.reserve_ajustements where type = 'depart') as reserve_de_depart;
