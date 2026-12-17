-- 90 : APERÇU avant de redémarrer l'appli (ne change rien, lecture seulement).
-- À lancer AVANT 91_redemarrer.sql, et à vérifier : tout ce qui est listé ici « à effacer » disparaîtra.
-- Outil (90+) : ne fait pas partie de la reconstruction de la base (scripts 01 à 12).

select 'à effacer' as quoi, 'lignes d''argent (dépenses, rentrées, fixes payés…)' as detail, count(*)::text as nombre from public.operations where type not in ('depart', 'deja_paye') and voyage_id is null
union all select 'gardé (devient « déjà payé »)', 'dépenses des voyages', count(*)::text from public.operations where voyage_id is not null
union all select 'gardé si v_garder_departs = true (dans 91)', 'montants de départ', count(*)::text from public.operations where type = 'depart'
union all select 'à effacer', 'cases payées ou modifiées des fixes', count(*)::text from public.charges_mois
union all select 'à effacer', 'vérifications de solde', count(*)::text from public.verifications
union all select 'à effacer', 'remboursements déjà reçus', count(*)::text from public.remboursements where recu_le is not null
union all select 'gardé', 'remboursements attendus pas encore reçus', count(*)::text from public.remboursements where recu_le is null
union all select 'gardé', 'voyages', count(*)::text from public.voyages
union all select 'gardé', 'dons réguliers', count(*)::text from public.dons_reguliers
union all select 'à effacer', 'ajustements de la réserve des fixes', count(*)::text from public.reserve_ajustements where type <> 'depart'
union all select 'gardé si v_garder_departs = true (dans 91)', 'réserve des fixes de départ', count(*)::text from public.reserve_ajustements where type = 'depart'
union all select 'à effacer', 'versements et retraits des placements', count(*)::text from public.placements_mouvements
union all select 'à effacer', 'enveloppe vacances : ' || nom, '1' from public.personnes where debut is not null
union all select 'à effacer', 'charge arrêtée : ' || nom || ' (depuis ' || to_char(fin, 'MM/YYYY') || ')', '1' from public.charges where fin is not null
union all select 'gardé', 'charges fixes en cours (prévu actuel repris au départ)', count(*)::text from public.charges where fin is null
union all select 'gardé', 'personnes (Jérôme, Régine, carnets de dettes)', count(*)::text from public.personnes where debut is null
union all select 'gardé', 'valeurs des placements (relevés mensuels)', count(*)::text from public.placements_valeurs
union all select 'gardé', 'relevés des compteurs (Excel 2026 compris)', count(*)::text from public.releves
union all select 'gardé', 'comptes, cartes, catégories, sources, placements, compteurs', 'tous'
union all select 'date de départ actuelle', to_char(date_depart, 'DD/MM/YYYY'), '' from public.parametres where id = 1;
