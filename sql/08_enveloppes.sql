-- 08 : enveloppe Vacances (onglet Dépenses).
-- Rejouable : uniquement des "create or replace" et des droits.
-- Pas "security definer" : la fonction tourne avec les droits de la personne connectée (RLS : membres seulement).

-- Nouvelle enveloppe pour quelques mois, avec un budget versé le premier mois. Tout ou rien. Renvoie son numéro.
--   p_debut, p_fin : premier et dernier mois (le 1er du mois) ; p_budget en centimes (0 = pas de budget).
create or replace function public.creer_enveloppe(p_nom text, p_debut date, p_fin date, p_budget bigint)
returns bigint
language plpgsql set search_path = '' as $$
declare
  v_id bigint;
  v_debut date := date_trunc('month', p_debut)::date;
  v_fin date := date_trunc('month', p_fin)::date;
begin
  if v_fin < v_debut then
    raise exception 'Le dernier mois est avant le premier';
  end if;
  if p_budget is null or p_budget < 0 or p_budget > 100000000 then
    raise exception 'Budget invalide';
  end if;
  insert into public.personnes (nom, type, debut, fin, ordre)
  values (trim(p_nom), 'enveloppe', v_debut, v_fin, (select coalesce(max(ordre), 0) + 1 from public.personnes))
  returning id into v_id;
  if p_budget > 0 then
    insert into public.operations (date, montant, type, personne_id, note)
    values (v_debut, p_budget, 'versement', v_id, 'Budget');
  end if;
  return v_id;
end;
$$;

revoke all on function public.creer_enveloppe(text, date, date, bigint) from public, anon;
grant execute on function public.creer_enveloppe(text, date, date, bigint) to authenticated;

-- Vérification : la fonction existe
select count(*) as fonction from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'creer_enveloppe';
