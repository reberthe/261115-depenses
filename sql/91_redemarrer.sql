-- 91 : REDÉMARRER l'appli à une nouvelle date de départ. ⚠️ EFFACE les essais, sans retour en arrière.
-- Lancer d'abord 90_redemarrer_apercu.sql et vérifier la liste.
-- Servira deux fois : le 1/12/2026 (mois de test) puis le 1/1/2027 (vrai démarrage) : changer la date ci-dessous.
-- Outil (90+) : ne fait pas partie de la reconstruction de la base (scripts 01 à 12).
--
-- Efface : toutes les lignes d'argent, les cases des fixes, les vérifications, les remboursements attendus,
--          la réserve des fixes, les mouvements des placements, les enveloppes vacances, les charges arrêtées.
--          Les montants de départ sont gardés si v_garder_departs = true (ci-dessous), sinon effacés.
-- Garde  : les listes (comptes, cartes, personnes, catégories, sources, charges en cours, placements, compteurs),
--          les valeurs des placements et les relevés des compteurs,
--          les voyages (leurs dépenses deviennent « déjà payé » : elles restent dans le voyage sans toucher aux comptes),
--          les remboursements attendus pas encore reçus, et les dons réguliers.
-- Demande les scripts 16 à 18 (voyages, remboursements, dons réguliers).
-- Le prévu de chaque charge et l'argent de poche repartent de leur dernier montant, à la nouvelle date.
-- Tout se fait d'un coup : si une étape échoue, rien n'est effacé.

do $$
declare
  v_depart date := '2026-12-01';   -- ← NOUVELLE DATE DE DÉPART (le 1er d'un mois)
  v_garder_departs boolean := true; -- ← true : garder les montants de départ déjà tapés (ramenés à la veille du départ)
begin
  if extract(day from v_depart) <> 1 then
    raise exception 'La date de départ doit être le 1er d''un mois';
  end if;

  -- 0. Les dépenses des voyages restent dans leur voyage, en « déjà payé » (plus aucun compte touché)
  update public.operations set type = 'deja_paye', compte_id = null, carte_id = null, releve = null, auto_cle = null
  where voyage_id is not null and type = 'depense';

  -- 1. Les essais
  delete from public.charges_mois;                -- supprime aussi les lignes des fixes payés
  delete from public.placements_mouvements;
  delete from public.verifications;
  delete from public.remboursements where recu_le is not null;   -- ceux pas encore reçus restent attendus
  update public.remboursements set operation_id = null;
  if v_garder_departs then
    delete from public.operations where type not in ('depart', 'deja_paye')
      or personne_id in (select id from public.personnes where debut is not null);
    delete from public.reserve_ajustements where type <> 'depart';
    update public.operations set date = v_depart - 1 where type = 'depart';
    update public.reserve_ajustements set date = v_depart - 1;
  else
    delete from public.operations where type <> 'deja_paye';
    delete from public.reserve_ajustements;
  end if;
  delete from public.automatismes;                -- l'argent de poche du 1er sera recréé à la nouvelle date
  delete from public.personnes where debut is not null;   -- enveloppes vacances d'essai
  delete from public.charges where fin is not null;       -- charges arrêtées (et leur prévu)

  -- 2. Prévu des charges : le dernier montant connu avant la nouvelle date repart à cette date
  delete from public.charges_prevu cp
  where cp.a_partir_de < v_depart
    and exists (select 1 from public.charges_prevu x where x.charge_id = cp.charge_id
                and x.a_partir_de > cp.a_partir_de and x.a_partir_de <= v_depart);
  update public.charges_prevu set a_partir_de = v_depart where a_partir_de < v_depart;

  -- 3. Argent de poche : même chose
  delete from public.montants_mensuels mm
  where mm.a_partir_de < v_depart
    and exists (select 1 from public.montants_mensuels x where x.personne_id = mm.personne_id
                and x.a_partir_de > mm.a_partir_de and x.a_partir_de <= v_depart);
  update public.montants_mensuels set a_partir_de = v_depart where a_partir_de < v_depart;

  -- 4. La nouvelle date
  update public.parametres set date_depart = v_depart where id = 1;
end;
$$;

-- Vérification : date de départ, plus aucune ligne d'argent, charges et prévus à la nouvelle date
select
  (select to_char(date_depart, 'DD/MM/YYYY') from public.parametres where id = 1) as date_depart,
  (select count(*) from public.operations where type not in ('depart', 'deja_paye')) as lignes_argent,
  (select count(*) from public.operations where type = 'deja_paye') as lignes_voyages_gardees,
  (select count(*) from public.operations where type = 'depart') as departs_gardes,
  (select count(*) from public.charges) as charges,
  (select count(*) from public.charges_prevu where a_partir_de < (select date_depart from public.parametres where id = 1)) as prevus_avant_depart,
  (select coalesce(sum(cp.montant), 0) from public.charges_prevu cp
   where cp.a_partir_de = (select date_depart from public.parametres where id = 1)) / 100.0 as total_prevu_par_mois;
