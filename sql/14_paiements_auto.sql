-- 14 : les charges « prélevées chaque mois » se mettent « payé » toutes seules, le jour du prélèvement. Rejouable.
-- Pas "security definer" : tout tourne avec les droits de la personne connectée (RLS : membres seulement).
--
-- Règles :
--   - seulement les charges prélevées chaque mois (pas les annuelles ni les « quand il faut ») ;
--   - seulement celles qui ont un jour de prélèvement noté (« le 15 ») : c'est ce qui dit qu'elles sont
--     vraiment prélevées par la banque. Sans jour (cadeaux, provisions…), on continue à cocher à la main.
--     Pour rendre une charge automatique : ⋯ → échéance → « prélevé le … ».
--     (le 31 devient le dernier jour d'un mois plus court) ;
--   - au montant prévu du mois, avec la date du prélèvement, sur le compte ou la carte de la charge ;
--   - les jours manqués (appli pas ouverte) sont rattrapés, jamais avant le départ ;
--   - un paiement annulé ne revient jamais (clé gardée dans « automatismes ») ;
--   - jamais pour une charge « payée en plusieurs fois ».

-- 0. Une charge peut être « payée en plusieurs fois » (script 15) : jamais payée toute seule
alter table public.charges add column if not exists en_plusieurs_fois boolean not null default false;

-- 1. Automatismes : argent de poche, débits Visa (comme le script 09), et maintenant les prélèvements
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

  -- 3. Prélèvements du mois : « payé » tout seul, le jour du prélèvement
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

  return v_total;
end;
$$;

revoke all on function public.creer_automatismes() from public, anon;
grant execute on function public.creer_automatismes() to authenticated;

-- 2. Annuler un paiement (comme le script 07) : pour une charge prélevée chaque mois,
-- la clé du mois est gardée, pour que le paiement automatique ne revienne pas.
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
  if (select ch.echeance_type from public.charges ch where ch.id = p_charge_id) = 'jour' then
    insert into public.automatismes (cle)
    values ('fixe:' || p_charge_id || ':' || to_char(date_trunc('month', p_mois), 'YYYY-MM'))
    on conflict (cle) do nothing;
  end if;
end;
$$;

revoke all on function public.annuler_paiement(bigint, date) from public, anon;
grant execute on function public.annuler_paiement(bigint, date) to authenticated;

-- Vérification : les prélèvements déjà passés ce mois-ci et pas encore payés (ils le seront à la prochaine ouverture)
select count(*) as prelevements_a_payer_tout_seuls
from public.v_charges_grille g
where g.echeance_type = 'jour' and g.echeance_jour is not null and g.etat = 'cote' and g.montant > 0
  and g.mois = date_trunc('month', prive.aujourdhui())
  and (g.mois + (least(g.echeance_jour,
                       extract(day from (g.mois + interval '1 month' - interval '1 day'))::integer) - 1)) <= prive.aujourdhui();
