-- 12 : onglet Compteurs. Rejouable.
-- Pas "security definer" : la fonction tourne avec les droits de la personne connectée (RLS : membres seulement).

-- Tous les index d'un relevé (une date), d'un coup.
--   p_valeurs : [{"id": 1, "valeur": 1009.5, "nouveau": false}, …]
--   valeur null = pas d'index à cette date pour ce compteur (efface s'il y en avait un).
--   nouveau = true : le compteur a été remplacé, pas de consommation calculée ce mois-là.
-- Si un relevé existe déjà à cette date, il est remplacé. Renvoie le nombre d'index enregistrés.
create or replace function public.enregistrer_releves(p_date date, p_valeurs jsonb)
returns integer
language plpgsql set search_path = '' as $$
declare
  v_n integer := 0;
  r record;
begin
  if p_date is null then
    raise exception 'Date manquante';
  end if;
  for r in select * from jsonb_to_recordset(coalesce(p_valeurs, '[]')) as x(id bigint, valeur numeric, nouveau boolean) loop
    if r.valeur is null then
      delete from public.releves where compteur_id = r.id and date = p_date;
    else
      insert into public.releves (compteur_id, date, valeur, nouveau_compteur)
      values (r.id, p_date, r.valeur, coalesce(r.nouveau, false))
      on conflict (compteur_id, date) do update set valeur = excluded.valeur, nouveau_compteur = excluded.nouveau_compteur;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.enregistrer_releves(date, jsonb) from public, anon;
grant execute on function public.enregistrer_releves(date, jsonb) to authenticated;

-- Vérification : la fonction existe
select count(*) as fonction from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'enregistrer_releves';
