-- 09 : onglet Rentrées. Régine tape elle-même les salaires (ils changent tous les mois) :
-- l'appli ne prépare plus de salaire « à confirmer ». Rejouable.
--
-- Automatismes, appelés à chaque ouverture de l'appli. Ils rattrapent les mois manqués
-- et ne créent jamais de doublon (clé unique), même si l'iPad et l'iPhone s'ouvrent en même temps.
--   1. argent de poche versé le 1er du mois (une ligne supprimée n'est jamais recréée) ;
--   2. débit Visa « à confirmer » pour chaque relevé clôturé, daté du 1er du mois suivant
--      (un débit supprimé par erreur est recréé : un relevé clôturé doit toujours être débité).
-- Renvoie le nombre de lignes créées.
create or replace function public.creer_automatismes()
returns integer
language plpgsql set search_path = '' as $$
declare
  v_mois_courant date := date_trunc('month', prive.aujourdhui())::date;
  v_n integer;
  v_total integer := 0;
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
  select (r.releve + interval '1 month')::date, -r.total, 'debit_visa', 'a_confirmer', r.compte_debit_id,
         r.carte_id, r.releve, 'visa:' || r.carte_id || ':' || to_char(r.releve, 'YYYY-MM'),
         'Débit du relevé ' || r.carte
  from public.v_releves_visa r
  where r.etat = 'a_debiter' and r.debit_id is null and r.total > 0
  on conflict do nothing;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  return v_total;
end;
$$;

-- Les salaires « à confirmer » déjà préparés pendant l'essai sont retirés
delete from public.operations where type = 'rentree' and statut = 'a_confirmer' and auto_cle like 'salaire:%';

-- Vérification : plus aucun salaire à confirmer
select count(*) as salaires_a_confirmer from public.operations where type = 'rentree' and statut = 'a_confirmer';
