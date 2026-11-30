-- 11 : onglet Avoirs, vue Placements. Rejouable.
-- Pas "security definer" : les fonctions tournent avec les droits de la personne connectée (RLS : membres seulement).

-- Un mouvement de placement peut venir d'un compte (ou y arriver) : la ligne du compte est liée
alter table public.placements_mouvements
  add column if not exists operation_id bigint unique references public.operations (id) on delete set null;
grant insert (operation_id) on public.placements_mouvements to authenticated;

-- Versement (montant > 0) ou retrait (montant < 0) sur un placement.
-- p_compte_id : le compte d'où vient l'argent (ou où il arrive) ; null = « déjà compté »
-- (ex. Delta Lloyd, déjà payé par les Fixes : rien ne doit sortir une 2e fois d'un compte).
-- Tout ou rien. Renvoie le numéro du mouvement.
create or replace function public.ajouter_mouvement_placement(p_placement_id bigint, p_date date, p_montant bigint,
                                                               p_compte_id bigint, p_note text)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_nom text;
  v_operation bigint;
  v_id bigint;
begin
  if p_montant is null or p_montant = 0 or abs(p_montant) > 100000000000 then
    raise exception 'Montant invalide';
  end if;
  select pl.nom into v_nom from public.placements pl where pl.id = p_placement_id;
  if v_nom is null then
    raise exception 'Placement introuvable';
  end if;
  if p_compte_id is not null then
    -- Versement : l'argent sort du compte ; retrait : il y arrive
    insert into public.operations (date, montant, type, compte_id, groupe, note)
    values (p_date, -p_montant, 'virement', p_compte_id, gen_random_uuid(),
            (case when p_montant > 0 then 'Versement · ' else 'Retrait · ' end) || v_nom)
    returning id into v_operation;
  end if;
  insert into public.placements_mouvements (placement_id, date, montant, note, operation_id)
  values (p_placement_id, p_date, p_montant, nullif(trim(p_note), ''), v_operation)
  returning id into v_id;
  return v_id;
end;
$$;

-- Supprimer un mouvement, avec sa ligne sur le compte s'il en a une. Tout ou rien.
create or replace function public.supprimer_mouvement_placement(p_id bigint)
returns void
language plpgsql set search_path = '' as $$
declare v_operation bigint;
begin
  delete from public.placements_mouvements where id = p_id returning operation_id into v_operation;
  if not found then
    raise exception 'Mouvement introuvable';
  end if;
  if v_operation is not null then
    delete from public.operations where id = v_operation;
  end if;
end;
$$;

-- Valeurs d'un mois pour plusieurs placements, d'un coup.
--   p_valeurs : [{"id": 1, "valeur": 1279000, "frais": 420}, …] ; valeur null = pas de valeur ce mois-là (efface).
create or replace function public.enregistrer_valeurs_placements(p_mois date, p_valeurs jsonb)
returns integer
language plpgsql set search_path = '' as $$
declare
  v_mois date := date_trunc('month', p_mois)::date;
  v_n integer := 0;
  r record;
begin
  for r in select * from jsonb_to_recordset(coalesce(p_valeurs, '[]')) as x(id bigint, valeur bigint, frais bigint) loop
    if r.valeur is null then
      delete from public.placements_valeurs where placement_id = r.id and mois = v_mois;
    else
      insert into public.placements_valeurs (placement_id, mois, valeur, frais)
      values (r.id, v_mois, r.valeur, coalesce(r.frais, 0))
      on conflict (placement_id, mois) do update set valeur = excluded.valeur, frais = excluded.frais;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.ajouter_mouvement_placement(bigint, date, bigint, bigint, text) from public, anon;
revoke all on function public.supprimer_mouvement_placement(bigint) from public, anon;
revoke all on function public.enregistrer_valeurs_placements(date, jsonb) from public, anon;
grant execute on function public.ajouter_mouvement_placement(bigint, date, bigint, bigint, text) to authenticated;
grant execute on function public.supprimer_mouvement_placement(bigint) to authenticated;
grant execute on function public.enregistrer_valeurs_placements(date, jsonb) to authenticated;

-- Vérification : 3 fonctions, et la colonne de lien
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('ajouter_mouvement_placement', 'supprimer_mouvement_placement', 'enregistrer_valeurs_placements')) as fonctions,
  (select count(*) from information_schema.columns
   where table_schema = 'public' and table_name = 'placements_mouvements' and column_name = 'operation_id') as colonne_lien;
