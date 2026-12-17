// Onglet Fixes : vue Mois (pour cocher) et vue Année (la grille, comme l'Excel)

const fixes = {
  vue: 'mois',          // 'mois' ou 'annee'
  mois: null,           // mois affiché, "AAAA-MM-01"
  annee: null,          // année affichée dans la vue Année
  depart: null,         // date de départ de l'appli
  aConfirmer: null,     // charge sur laquelle on a touché une fois pour annuler
  minuteur: null,
  conteneur: null,
  listes: null,         // comptes, cartes et groupes pour les menus (fixes_modifier.js)
  reserves: null,       // réserve de chaque charge aujourd'hui (Map), seulement pour le mois en cours
  auto: new Set(),      // cases du mois payées toutes seules (prélèvements, script 14)
  plusieurs: new Set(), // charges « payées en plusieurs fois » (script 15)
  parties: new Map(),   // case → total déjà payé, pour les cases payées en plusieurs fois
  notes: new Map(),     // case → notes des paiements (« anniversaire · Noël »)
  occupe: false         // une modification est en cours
};

ONGLETS.fixes = {
  async afficher(conteneur) {
    fixes.conteneur = conteneur;
    if (!fixes.mois) fixes.mois = moisDe(aujourdhui());
    if (!fixes.depart) {
      const p = await demander(client.from('parametres').select('date_depart').single());
      fixes.depart = p ? p.date_depart : fixes.mois;
    }
    await dessinerFixes();
  }
};

// Toujours entre le mois de départ et décembre de l'année prochaine (comme la base)
function moisPermis(mois) {
  const fin = (Number(aujourdhui().slice(0, 4)) + 1) + '-12-01';
  return mois >= fixes.depart && mois <= fin;
}

async function dessinerFixes() {
  const c = fixes.conteneur;
  const choix = el('div', { class: 'segments', role: 'group', 'aria-label': 'Vue' },
    el('button', { type: 'button', 'aria-pressed': String(fixes.vue === 'mois'), onclick: () => { fixes.vue = 'mois'; dessinerFixes(); } }, 'Mois'),
    el('button', { type: 'button', 'aria-pressed': String(fixes.vue === 'annee'), onclick: () => { fixes.vue = 'annee'; fixes.annee = Number(fixes.mois.slice(0, 4)); dessinerFixes(); } }, 'Année'));

  if (fixes.vue === 'annee') {
    await dessinerAnnee(c, choix);
    return;
  }

  const precedent = ajouterMois(fixes.mois, -1);
  const suivant = ajouterMois(fixes.mois, 1);
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois précédent', disabled: !moisPermis(precedent),
      onclick: () => { fixes.mois = precedent; dessinerFixes(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte' }, nomMois(fixes.mois)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois suivant', disabled: !moisPermis(suivant),
      onclick: () => { fixes.mois = suivant; dessinerFixes(); } }, icone('droite')));

  // Données : les cases du mois, la réserve, et les charges annuelles à venir
  const moisCourant = moisDe(aujourdhui());
  const [lignes, reserve, annuelles, reserves, autos, plusieurs, parties] = await Promise.all([
    demander(client.from('v_charges_grille').select('*').eq('mois', fixes.mois).order('ordre').order('charge_id')),
    demander(client.from('v_reserve_fixes').select('reserve').single()),
    demander(client.from('v_charges_grille').select('charge_id, nom, mois')
      .eq('mois_echeance', true).eq('etat', 'cote')
      .gte('mois', moisCourant).lte('mois', ajouterMois(moisCourant, 11)).order('mois')),
    fixes.mois === moisCourant ? demander(client.from('v_reserve_charges').select('charge_id, reserve')) : [],
    demander(client.from('operations').select('charge_mois_id').like('auto_cle', 'fixe:%')
      .gte('date', fixes.mois).lt('date', ajouterMois(fixes.mois, 1))),
    demander(client.from('charges').select('id').eq('en_plusieurs_fois', true)),
    demander(client.from('v_parties_charges').select('charge_mois_id, paye, notes').eq('mois', fixes.mois))
  ]);
  retenirParties(plusieurs, parties);
  fixes.auto = new Set((autos || []).map((o) => o.charge_mois_id));
  if (lignes === null) return;
  // La réserve de chaque charge n'a de sens qu'aujourd'hui : affichée seulement dans le mois en cours
  fixes.reserves = fixes.mois === moisCourant && reserves ? new Map(reserves.map((r) => [r.charge_id, r.reserve])) : null;
  const boutonDepart = el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: feuilleReserveDepart }, 'Réserve de départ');

  const totalPrevu = lignes.reduce((s, l) => s + l.montant, 0);
  const totalPaye = lignes.filter((l) => l.etat === 'paye').reduce((s, l) => s + l.montant, 0);

  const resume = el('div', { class: 'resume' },
    carteChiffre('Prévu ce mois', euros(totalPrevu)),
    carteChiffre('Payé', euros(totalPaye), 'bleu'),
    carteChiffre('Mis de côté', euros(totalPrevu - totalPaye), 'orange'),
    carteChiffre('Réserve totale', reserve ? euros(reserve.reserve) : '—', 'fonce'));

  const bandeau = fixes.mois === moisCourant ? bandeauAPayer(lignes, annuelles || []) : null;

  if (lignes.length === 0) {
    remplir(c, enTete('Fixes', [choix, selecteur], [boutonDepart]), resume,
      el('p', { class: 'vide', text: 'Aucune charge ce mois-là.' }));
    return;
  }

  remplir(c, enTete('Fixes', [choix, selecteur], [boutonDepart]), resume, bandeau, colonnesDeGroupes(lignes));
}

function carteChiffre(titre, valeur, couleur = '') {
  return el('div', { class: 'carte chiffre-carte ' + couleur },
    el('div', { class: 'chiffre-titre', text: titre }),
    el('div', { class: 'chiffre-valeur chiffre', text: valeur }));
}

// ---------- Bandeau « À payer bientôt » ----------

function bandeauAPayer(lignes, annuelles) {
  const jour = Number(aujourdhui().slice(8, 10));
  const pastilles = [];
  // Prélèvements du mois pas encore cochés (seulement ceux qui ont un jour)
  lignes.filter((l) => l.echeance_type === 'jour' && l.echeance_jour && l.etat === 'cote')
    .sort((a, b) => a.echeance_jour - b.echeance_jour)
    .forEach((l) => {
      const urgent = l.echeance_jour - jour <= 7; // en retard ou dans les 7 jours
      pastilles.push(el('span', { class: 'pastille' + (urgent ? ' urgente' : '') },
        el('strong', { text: 'le ' + l.echeance_jour }), ' ' + l.nom + ' · ', el('span', { class: 'chiffre', text: euros(l.montant) })));
    });
  // Charges annuelles dans les 12 prochains mois (urgentes ce mois-ci et le suivant)
  const limite = ajouterMois(moisDe(aujourdhui()), 1);
  annuelles.forEach((a) => {
    pastilles.push(el('span', { class: 'pastille' + (a.mois <= limite ? ' urgente' : '') },
      el('strong', { text: nomDuMois(Number(a.mois.slice(5, 7)), true) }), ' ' + a.nom));
  });
  if (pastilles.length === 0) return null;
  return el('div', { class: 'bandeau' }, el('span', { class: 'bandeau-titre', text: 'À payer bientôt' }), ...pastilles);
}

// ---------- Groupes et lignes ----------

// Répartit les groupes en 2 colonnes à peu près égales (en gardant l'ordre)
function colonnesDeGroupes(lignes) {
  const groupes = [];
  lignes.forEach((l) => {
    let g = groupes.find((x) => x.nom === l.groupe);
    if (!g) { g = { nom: l.groupe, lignes: [] }; groupes.push(g); }
    g.lignes.push(l);
  });
  const moitie = lignes.length / 2;
  const gauche = [], droite = [];
  let compte = 0;
  groupes.forEach((g) => {
    (compte + g.lignes.length / 2 <= moitie ? gauche : droite).push(g);
    compte += g.lignes.length;
  });
  const colonne = (liste) => el('div', { class: 'colonne' }, ...liste.map(carteGroupe));
  return el('div', { class: 'colonnes' }, colonne(gauche), colonne(droite));
}

function carteGroupe(g) {
  const paye = g.lignes.filter((l) => l.etat === 'paye').reduce((s, l) => s + l.montant, 0);
  const total = g.lignes.reduce((s, l) => s + l.montant, 0);
  return el('section', { class: 'carte groupe' },
    el('div', { class: 'groupe-haut' },
      el('h2', { text: g.nom }),
      el('span', { class: 'chiffre groupe-resume', text: euros(paye) + ' payés sur ' + euros(total) })),
    ...g.lignes.map(ligneCharge),
    el('button', { type: 'button', class: 'bouton-texte groupe-ajout', onclick: () => feuilleNouvelle(g.nom) }, icone('plus', 18), 'Charge'));
}

// Petite ligne sous le nom : quand est-ce que ça se paie
// Retient les charges en plusieurs fois et ce qui est déjà payé dans chaque case
function retenirParties(plusieurs, parties) {
  fixes.plusieurs = new Set((plusieurs || []).map((x) => x.id));
  fixes.parties = new Map((parties || []).map((x) => [x.charge_mois_id, x.paye]));
  fixes.notes = new Map((parties || []).filter((x) => x.notes).map((x) => [x.charge_mois_id, x.notes]));
}

// Notes des paiements de la case (« anniversaire · Noël »), ou '' s'il n'y en a pas
function notesDe(l) {
  return l.charge_mois_id && fixes.notes ? (fixes.notes.get(l.charge_mois_id) || '') : '';
}

// Champ « À récupérer de la mutuelle » : devient un remboursement attendu (Avoirs → On me doit)
function champMutuelleFixe(id) {
  return el('input', { id, inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00' });
}
function lireMutuelle(input, total) {
  if (!input.value.trim()) return 0;
  const m = lireMontant(input.value);
  return m === null || m > total ? null : m;
}

// Champ « Note » facultatif des paiements (ex. de quel cadeau il s'agit)
function champNote(id) {
  return el('input', { id, autocomplete: 'off', maxlength: '100', placeholder: 'ex. anniversaire, Noël…' });
}

// Déjà payé dans une case pas encore finie (0 s'il n'y a rien)
function dejaPaye(l) {
  return l.etat === 'cote' && l.charge_mois_id ? (fixes.parties.get(l.charge_mois_id) || 0) : 0;
}

function texteEcheance(l) {
  const note = notesDe(l);
  return texteEcheanceSansNote(l) + (note ? ' · ' + note : '');
}

function texteEcheanceSansNote(l) {
  const carte = l.carte_id ? ' · par carte' : '';
  const partiel = dejaPaye(l);
  if (partiel) return 'payé ' + euros(partiel) + (l.echeance_type === 'jour' ? ' · reste ' + euros(Math.max(l.montant - partiel, 0)) : ' ce mois-ci') + carte;
  if (fixes.plusieurs.has(l.charge_id) && l.etat !== 'paye') return 'en plusieurs fois' + carte;
  if (l.etat === 'paye') return (fixes.auto.has(l.charge_mois_id) ? 'payé tout seul le ' : 'payé le ') + jourCourt(l.date_paiement) + carte;
  if (l.echeance_type === 'jour') return (l.echeance_jour ? 'prélevé le ' + l.echeance_jour + ' · payé tout seul' : 'chaque mois · à cocher') + carte;
  if (l.echeance_type === 'mois') return (l.mois_echeance ? 'à payer ce mois-ci' : 'mis de côté · payé en ' + nomDuMois(l.echeance_mois)) + carte;
  return 'mis de côté · payé quand il faut' + carte;
}

function ligneCharge(l) {
  const paye = l.etat === 'paye';
  const enAttente = fixes.aConfirmer === l.charge_id + '|' + l.mois;
  const pilule = paye
    ? el('span', { class: 'pilule payee' + (enAttente ? ' a-confirmer' : '') }, enAttente ? 'Annuler ?' : icone('coche', 14), enAttente ? null : 'Payé')
    : dejaPaye(l) ? el('span', { class: 'pilule encours' }, 'En cours')
    : el('span', { class: 'pilule cote' }, 'Mis de côté');
  return el('div', { class: 'ligne-cadre' }, el('button', {
    type: 'button', class: 'ligne',
    'aria-label': l.nom + ', ' + euros(l.montant) + ', ' + (paye ? 'payé' : 'mis de côté') + '. ' + (paye ? 'Toucher deux fois pour annuler.' : 'Toucher pour payer.'),
    onclick: () => toucherLigne(l)
  },
    el('span', { class: 'ligne-texte' },
      el('span', { class: 'ligne-nom', text: l.nom }),
      el('span', { class: 'ligne-detail', text: texteEcheance(l) }),
      texteReserve(l)),
    el('span', { class: 'ligne-montant chiffre', text: euros(l.montant) }),
    pilule),
    el('button', { type: 'button', class: 'ligne-plus', 'aria-label': 'Modifier ' + l.nom, onclick: () => feuilleModifier(l) }, icone('points')));
}

// « en réserve : 440,00 € » ou « manque 35,00 € » (en rouge), sous la charge, dans le mois en cours.
// Une charge prélevée chaque mois n'affiche rien quand sa réserve est à 0 (cas normal une fois payée).
function texteReserve(l) {
  if (!fixes.reserves || !fixes.reserves.has(l.charge_id)) return null;
  const r = fixes.reserves.get(l.charge_id);
  if (r === 0 && l.echeance_type === 'jour') return null;
  return el('span', { class: 'ligne-reserve' + (r < 0 ? ' negatif' : ''), text: r < 0 ? 'manque ' + euros(-r) : 'en réserve : ' + euros(r) });
}

// ---------- Payer et annuler ----------

function toucherCase(x) { toucherLigne(x); } // même comportement dans la grille

async function toucherLigne(l) {
  // Charge payée en plusieurs fois (ou mois déjà payé en partie) : la feuille des paiements du mois
  if (fixes.plusieurs.has(l.charge_id) || fixes.parties.has(l.charge_mois_id)) { feuilleParties(l); return; }
  if (l.etat === 'paye') {
    // Annuler en deux touchers : le premier demande confirmation pendant 4 secondes
    const cle = l.charge_id + '|' + l.mois;
    if (fixes.aConfirmer !== cle) {
      fixes.aConfirmer = cle;
      clearTimeout(fixes.minuteur);
      fixes.minuteur = setTimeout(() => { fixes.aConfirmer = null; dessinerFixes(); }, 4000);
      dessinerFixes();
      return;
    }
    clearTimeout(fixes.minuteur);
    fixes.aConfirmer = null;
    if (await lancer('annuler_paiement', { p_charge_id: l.charge_id, p_mois: l.mois })) afficherMessage(l.nom + ' : paiement annulé');
    dessinerFixes();
    return;
  }
  if (l.echeance_type === 'jour') {
    // Prélèvement mensuel : payé au montant prévu, aujourd'hui
    if (l.montant <= 0) { afficherMessage('Montant prévu à 0 € : rien à payer.', true); return; }
    await payer(l, l.montant, aujourdhui());
    return;
  }
  feuillePayer(l); // charge annuelle ou « quand il faut » : on demande le montant de la facture
}

async function payer(l, montant, date, note = null) {
  const r = await demander(client.rpc('payer_charge', { p_charge_id: l.charge_id, p_mois: l.mois, p_montant: montant, p_date: date, p_note: note }));
  if (r !== null) afficherMessage(l.nom + ' : payé ' + euros(montant));
  await dessinerFixes();
  return r !== null;
}

async function feuillePayer(l) {
  const r = await demander(client.from('v_reserve_charges').select('reserve').eq('charge_id', l.charge_id).single());
  const enReserve = r ? r.reserve : null;
  const propose = l.echeance_type === 'mois' ? l.montant * 12 : null;
  const champMontant = el('input', { id: 'payer-montant', inputmode: 'decimal', autocomplete: 'off',
    value: propose ? montantPourChamp(propose) : '' });
  const champDate = el('input', { id: 'payer-date', type: 'date', value: aujourdhui() });
  const note = champNote('payer-note');
  const mutuelle = champMutuelleFixe('payer-mutuelle');
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const bouton = el('button', { type: 'submit', class: 'bouton-principal' }, 'Payer');
  const formulaire = el('form', { class: 'formulaire' },
    enReserve === null ? null : el('p', { class: 'payer-reserve' + (enReserve < 0 ? ' negatif' : ''),
      text: enReserve < 0 ? 'Il manque ' + euros(-enReserve) + ' dans la réserve de cette charge.' : 'En réserve pour cette charge : ' + euros(enReserve) }),
    el('p', { class: 'aide', text: l.echeance_type === 'mois'
      ? 'Montant de la facture (proposé : 12 mois de ' + euros(l.montant) + ').'
      : 'Montant de la facture.' }),
    el('label', { for: 'payer-montant', text: 'Montant payé (€)' }), champMontant,
    el('label', { for: 'payer-date', text: 'Date du paiement' }), champDate,
    el('label', { for: 'payer-note', text: 'Note (facultatif)' }), note,
    el('label', { for: 'payer-mutuelle', text: 'À récupérer de la mutuelle (facultatif, €)' }), mutuelle,
    erreur, bouton);
  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 130 ou 130,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    const aRecuperer = lireMutuelle(mutuelle, montant);
    if (aRecuperer === null) { erreur.textContent = 'À récupérer : montant invalide (pas plus que le paiement).'; return; }
    bouton.disabled = true;
    fermerFeuille();
    if (await payer(l, montant, champDate.value, note.value.trim() || null)) {
      await remboursementAttendu(aRecuperer, note.value.trim() || l.nom, champDate.value);
      await apresPaiement(l, champDate.value);
    }
  });
  ouvrirFeuille('Payer · ' + l.nom, formulaire);
}

// Après une facture (annuelle ou « quand il faut ») : la réserve de la charge est-elle à 0 ?
//   négative → on propose un nouveau montant mensuel = payé sur les 12 derniers mois ÷ 12
//   positive → on propose de remettre le reste dans l'argent libre
async function apresPaiement(l, date) {
  const r = await demander(client.from('v_reserve_charges').select('reserve').eq('charge_id', l.charge_id).single());
  if (!r || r.reserve === 0) return;
  if (r.reserve > 0) { feuilleSurplus(l, r.reserve, date); return; }
  const unAnAvant = (Number(date.slice(0, 4)) - 1) + date.slice(4);
  const payes = await demander(client.from('v_charges_grille').select('montant').eq('charge_id', l.charge_id)
    .eq('etat', 'paye').gt('date_paiement', unAnAvant).lte('date_paiement', date));
  if (payes === null) return;
  feuilleNouveauMensuel(l, r.reserve, payes.reduce((s, x) => s + x.montant, 0), date);
}

function feuilleNouveauMensuel(l, reserve, paye12, date) {
  const mois = ajouterMois(moisDe(date), 1);
  const propose = Math.round(paye12 / 12);
  const actuel = l.prevu !== undefined && l.prevu !== null ? l.prevu : l.montant;
  const champMontant = el('input', { id: 'mensuel-montant', inputmode: 'decimal', autocomplete: 'off', value: montantPourChamp(propose) });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'payer-reserve negatif', text: 'La réserve de ' + l.nom + ' passe à ' + eurosSigne(reserve) + ' : il manque ' + euros(-reserve) + '.' }),
    el('p', { class: 'aide', text: 'Payé sur les 12 derniers mois : ' + euros(paye12) + ' ÷ 12 = ' + euros(propose) + ' par mois. '
      + 'L\'appli ne connaît que les paiements faits depuis le départ : corrige le montant s\'il manque des factures.' }),
    ...champ('mensuel-montant', 'Nouveau montant mensuel à partir de ' + nomMois(mois).toLowerCase() + ' (€)', champMontant),
    erreur,
    el('div', { class: 'boutons' },
      el('button', { type: 'submit', class: 'bouton-principal' }, 'Appliquer'),
      el('button', { type: 'button', class: 'bouton-secondaire', onclick: fermerFeuille }, 'Garder ' + euros(actuel))));
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (montant === null) { erreur.textContent = 'Montant invalide (ex. 12,50).'; return; }
    if (await lancer('changer_prevu', { p_charge_id: l.charge_id, p_mois: mois, p_montant: montant })) {
      fermerFeuille();
      afficherMessage(l.nom + ' : ' + euros(montant) + ' par mois à partir de ' + nomMois(mois).toLowerCase());
      dessinerFixes();
    }
  });
  ouvrirFeuille('Réserve · ' + l.nom, formulaire);
}

function feuilleSurplus(l, reste, date) {
  const rendre = el('button', { type: 'button', class: 'bouton-principal', onclick: async () => {
    rendre.disabled = true;
    const ok = await reussir(client.from('reserve_ajustements').insert({
      date, montant: -reste, type: 'ajustement', charge_id: l.charge_id, note: 'Surplus rendu à l\'argent libre' }));
    rendre.disabled = false;
    if (!ok) return;
    fermerFeuille();
    afficherMessage(euros(reste) + ' remis dans l\'argent libre');
    dessinerFixes();
  } }, 'Remettre ' + euros(reste) + ' dans l\'argent libre');
  ouvrirFeuille('Réserve · ' + l.nom,
    el('section', { class: 'carte formulaire' },
      el('p', { style: 'margin:0', text: 'Il reste ' + euros(reste) + ' de côté pour ' + l.nom + '.' }),
      el('p', { class: 'aide', text: 'Remis dans l\'argent libre, ils sont disponibles tout de suite (onglet Avoirs). '
        + 'Garde-les si d\'autres factures de cette charge arrivent encore (frais médicaux, entretien…).' })),
    el('div', { class: 'boutons' }, rendre,
      el('button', { type: 'button', class: 'bouton-secondaire', onclick: fermerFeuille }, 'Garder dans la réserve')));
}

// ---------- Payer en plusieurs fois ----------

async function feuilleParties(l) {
  const [lignes, listes, r] = await Promise.all([
    l.charge_mois_id ? demander(client.from('operations').select('id, date, montant, compte_id, carte_id, note')
      .eq('charge_mois_id', l.charge_mois_id).order('date').order('id')) : [],
    listesFixes(),
    demander(client.from('v_reserve_charges').select('reserve').eq('charge_id', l.charge_id).single())
  ]);
  if (lignes === null || !listes) return;
  const paye = lignes.reduce((s, o) => s - o.montant, 0);
  const fini = l.etat === 'paye';
  const mensuelle = l.echeance_type === 'jour';
  const reste = Math.max(l.montant - paye, 0);
  const nomMoyen = (o) => o.carte_id ? (listes.cartes.find((c) => c.id === o.carte_id) || {}).nom : (listes.comptes.find((c) => c.id === o.compte_id) || {}).nom;

  const resume = el('p', { class: 'payer-reserve', text: fini
    ? 'Payé en tout : ' + euros(paye) + '.'
    : mensuelle ? 'Prévu ' + euros(l.montant) + ' · payé ' + euros(paye) + ' · reste ' + euros(reste)
    : 'Payé ce mois-ci : ' + euros(paye) + (r ? ' · en réserve pour cette charge : ' + euros(r.reserve) : '') });

  const liste = el('section', { class: 'carte' },
    el('h3', { text: 'Paiements de ' + nomMois(l.mois).toLowerCase() }),
    lignes.length === 0 ? el('p', { class: 'aide', text: 'Rien de payé pour l\'instant.' }) : null,
    ...lignes.map((o) => {
      let confirme = false;
      const sup = el('button', { type: 'button', class: 'bouton-texte', 'aria-label': 'Supprimer ce paiement', onclick: async () => {
        if (!confirme) { confirme = true; sup.textContent = 'Toucher encore'; return; }
        if (await lancer('supprimer_partie', { p_operation_id: o.id })) { fermerFeuille(); afficherMessage(l.nom + ' : paiement supprimé'); dessinerFixes(); }
      } }, 'Supprimer');
      return el('div', { class: 'av-ligne' },
        el('span', { text: jourCourt(o.date) + ' · ' + (nomMoyen(o) || '')
          + (o.note && o.note.startsWith(l.nom + ' · ') ? ' · ' + o.note.slice(l.nom.length + 3) : '') }),
        el('span', { class: 'chiffre', text: euros(-o.montant) }), sup);
    }));

  if (fini) {
    ouvrirFeuille(l.nom + ' · ' + nomMois(l.mois), resume, liste,
      el('p', { class: 'aide', text: 'Supprimer un paiement remet le mois « en cours ».' }));
    return;
  }

  const champMontant = el('input', { id: 'partie-montant', inputmode: 'decimal', autocomplete: 'off', value: mensuelle && reste ? montantPourChamp(reste) : '' });
  const champDate = el('input', { id: 'partie-date', type: 'date', value: aujourdhui() });
  const payePar = menuPayePar('partie-paye', listes, l);
  const notePartie = champNote('partie-note');
  const mutuellePartie = champMutuelleFixe('partie-mutuelle');
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const bouton = el('button', { type: 'submit', class: 'bouton-principal' }, 'Payer');
  const formulaire = el('form', { class: 'formulaire carte' },
    el('h3', { text: 'Payer une partie' }),
    ...champ('partie-montant', 'Montant (€)', champMontant),
    ...champ('partie-date', 'Date', champDate),
    ...champ('partie-paye', 'Payé avec', payePar),
    ...champ('partie-note', 'Note (facultatif)', notePartie),
    ...champ('partie-mutuelle', 'À récupérer de la mutuelle (facultatif, €)', mutuellePartie),
    erreur, bouton);
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 70 ou 70,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    const aRecuperer = lireMutuelle(mutuellePartie, montant);
    if (aRecuperer === null) { erreur.textContent = 'À récupérer : montant invalide (pas plus que le paiement).'; return; }
    const [sorte, id] = payePar.value.split(':');
    bouton.disabled = true;
    const etat = await demander(client.rpc('payer_partie', { p_charge_id: l.charge_id, p_mois: l.mois, p_montant: montant, p_date: champDate.value,
      p_compte_id: sorte === 'compte' ? Number(id) : null, p_carte_id: sorte === 'carte' ? Number(id) : null,
      p_note: notePartie.value.trim() || null }));
    bouton.disabled = false;
    if (etat === null) return;
    fermerFeuille();
    afficherMessage(l.nom + ' : ' + euros(montant) + ' payés' + (etat === 'paye' ? ' · mois payé' : ''));
    await remboursementAttendu(aRecuperer, notePartie.value.trim() || l.nom, champDate.value);
    dessinerFixes();
  });

  let confirmeFin = false;
  const terminer = paye > 0 ? el('button', { type: 'button', class: 'bouton-secondaire', onclick: async () => {
    if (!confirmeFin) { confirmeFin = true; terminer.textContent = 'Toucher encore pour terminer'; return; }
    if (!await lancer('terminer_mois', { p_charge_id: l.charge_id, p_mois: l.mois })) return;
    fermerFeuille();
    afficherMessage(l.nom + ' : ' + nomMois(l.mois).toLowerCase() + ' terminé à ' + euros(paye));
    await dessinerFixes();
    if (!mensuelle) await apresPaiement(l, aujourdhui()); // facture close : réserve négative ou surplus ?
  } }, 'Terminer le mois') : null;

  ouvrirFeuille(l.nom + ' · ' + nomMois(l.mois), resume, formulaire, liste,
    terminer ? el('section', { class: 'carte formulaire' },
      el('p', { class: 'aide', text: mensuelle
        ? 'Le mois est fini et il reste ' + euros(reste) + ' ? « Terminer le mois » le passe « payé » à ' + euros(paye) + ' : le reste retourne dans l\'argent libre.'
        : 'Toute la facture est payée ? « Terminer le mois » la clôt à ' + euros(paye) + '.' }),
      terminer) : null);
}

// ---------- Réserve de départ : ce qui était déjà de côté pour chaque charge ----------

async function feuilleReserveDepart() {
  const [charges, departs] = await Promise.all([
    demander(client.from('v_reserve_charges').select('charge_id, nom, groupe, ordre, fin').order('ordre').order('charge_id')),
    demander(client.from('reserve_ajustements').select('charge_id, montant').eq('type', 'depart'))
  ]);
  if (charges === null || departs === null) return;
  const valeur = (id) => { const d = departs.find((x) => x.charge_id === id); return d ? d.montant : 0; };
  const nonAttribue = valeur(null);
  // Les charges encore en cours au départ, et celles qui ont déjà un montant
  const visibles = charges.filter((x) => !x.fin || x.fin > fixes.depart || valeur(x.charge_id) !== 0);
  const champs = [];
  const ligne = (id, nom, v) => {
    const input = el('input', { id: 'res-' + (id || 'na'), inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: '0',
      value: v ? montantPourChamp(v) : '' });
    champs.push({ id, nom, input });
    return el('div', { class: 'depart-ligne' }, el('label', { for: 'res-' + (id || 'na'), text: nom }), input);
  };
  const groupes = [];
  visibles.forEach((x) => {
    let g = groupes.find((y) => y.nom === x.groupe);
    if (!g) { g = { nom: x.groupe, charges: [] }; groupes.push(g); }
    g.charges.push(x);
  });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Ce qui était déjà de côté pour chaque charge au matin du ' + dateLongue(fixes.depart)
      + '. Une case vide vaut 0. Tu peux refaire autant de fois que tu veux. Ensuite, la réserve de chaque charge grandit avec ce qui est mis de côté chaque mois.' }),
    ...groupes.map((g) => el('section', { class: 'carte formulaire' }, el('h3', { text: g.nom }),
      ...g.charges.map((x) => ligne(x.charge_id, x.nom, valeur(x.charge_id))))),
    nonAttribue ? el('section', { class: 'carte formulaire' }, el('h3', { text: 'Non attribué' }),
      el('p', { class: 'aide', text: 'L\'ancien total tapé dans « Montants de départ ». Répartis-le dans les charges, puis mets 0 ici.' }),
      ligne(null, 'Non attribué', nonAttribue)) : null,
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer la réserve de départ'));
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    erreur.textContent = '';
    const pCharges = [];
    let pNonAttribue = null;
    for (const { id, nom, input } of champs) {
      const m = input.value.trim() === '' ? 0 : lireMontant(input.value);
      if (m === null) { erreur.textContent = nom + ' : montant invalide (ex. 440 ou 130,50).'; return; }
      if (id === null) pNonAttribue = m;
      else pCharges.push({ id, montant: m });
    }
    if (await lancer('enregistrer_reserves_depart', { p_charges: pCharges, p_non_attribue: pNonAttribue })) {
      fermerFeuille();
      afficherMessage('Réserve de départ enregistrée');
      dessinerFixes();
    }
  });
  ouvrirFeuille('Réserve de départ', formulaire);
}

// ---------- Vue Année ----------

const MOIS_COURTS = ['Janv', 'Févr', 'Mars', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'];

// 26540 → "265" (euros arrondis : la grille doit rester lisible)
function eurosRonds(centimes) {
  return Math.round(centimes / 100).toLocaleString(FORMAT_NOMBRE);
}

function texteEcheanceCourt(c) {
  const carte = c.carte_id ? ' · carte' : '';
  if (c.echeance_type === 'jour') return (c.echeance_jour ? 'le ' + c.echeance_jour : 'chaque mois') + carte;
  if (c.echeance_type === 'mois') return nomDuMois(c.echeance_mois) + carte;
  return 'quand il faut' + carte;
}

async function dessinerAnnee(c, choix) {
  if (!fixes.annee) fixes.annee = Number(fixes.mois.slice(0, 4));
  const premiereAnnee = Number(fixes.depart.slice(0, 4));
  const derniereAnnee = Number(aujourdhui().slice(0, 4)) + 1;
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année précédente', disabled: fixes.annee <= premiereAnnee,
      onclick: () => { fixes.annee -= 1; dessinerFixes(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte annee' }, String(fixes.annee)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année suivante', disabled: fixes.annee >= derniereAnnee,
      onclick: () => { fixes.annee += 1; dessinerFixes(); } }, icone('droite')));
  const legende = el('div', { class: 'legende' },
    el('span', {}, el('span', { class: 'temoin payee' }), 'Payé'),
    el('span', {}, el('span', { class: 'temoin cote' }), 'Mis de côté'),
    el('span', {}, el('span', { class: 'temoin encours' }), 'En cours'),
    el('span', {}, el('span', { class: 'temoin point' }), 'Échéance'));

  // Toutes les cases depuis le départ jusqu'à décembre de l'année affichée (pour la réserve de fin de mois)
  const fin = fixes.annee + '-12-01';
  const [cases, ajustements, plusieurs, parties] = await Promise.all([
    demanderTout(() => client.from('v_charges_grille').select('*')
      .gte('mois', fixes.depart).lte('mois', fin).order('mois').order('ordre').order('charge_id')),
    demander(client.from('reserve_ajustements').select('date, montant, charge_id')),
    demander(client.from('charges').select('id').eq('en_plusieurs_fois', true)),
    demander(client.from('v_parties_charges').select('charge_mois_id, paye, notes').gte('mois', fixes.depart).lte('mois', fin))
  ]);
  if (cases === null || ajustements === null) return;
  retenirParties(plusieurs, parties);

  const mois = Array.from({ length: 12 }, (_, i) => fixes.annee + '-' + String(i + 1).padStart(2, '0') + '-01');
  const moisCourant = moisDe(aujourdhui());

  // Une ligne par charge, avec ses cases de l'année
  const charges = new Map();
  cases.filter((x) => x.mois.slice(0, 4) === String(fixes.annee)).forEach((x) => {
    if (!charges.has(x.charge_id)) charges.set(x.charge_id, { info: x, cases: {} });
    charges.get(x.charge_id).cases[x.mois] = x;
  });
  const lignes = [...charges.values()].sort((a, b) => a.info.ordre - b.info.ordre || a.info.charge_id - b.info.charge_id);

  // Totaux par mois et réserve en fin de mois
  // (une case payée en partie compte ce qui est payé dans « payé », et le reste dans « mis de côté »)
  const paye = mois.map((m) => cases.filter((x) => x.mois === m).reduce((s, x) => s + (x.etat === 'paye' ? x.montant : dejaPaye(x)), 0));
  const cote = mois.map((m) => cases.filter((x) => x.mois === m && x.etat === 'cote').reduce((s, x) => s + x.montant - dejaPaye(x), 0));
  const reserve = mois.map((m) => {
    const finMois = ajouterMois(m, 1); // on compare avec « avant le 1er du mois suivant »
    return ajustements.filter((a) => a.date < finMois).reduce((s, a) => s + a.montant, 0)
      + cases.filter((x) => x.etat === 'cote' && x.mois <= m).reduce((s, x) => s + x.montant - dejaPaye(x), 0)
      + cases.filter((x) => x.etat === 'paye' && x.echeance_type !== 'jour' && x.mois <= m).reduce((s, x) => s + (x.prevu || 0), 0)
      - cases.filter((x) => x.etat === 'paye' && x.echeance_type !== 'jour' && x.date_paiement < finMois).reduce((s, x) => s + x.montant, 0);
  });

  // Réserve de chaque charge à la fin du mois en cours (ou de décembre pour une autre année), même calcul que la base
  const moisReserve = String(fixes.annee) === moisCourant.slice(0, 4) ? moisCourant : fixes.annee + '-12-01';
  const finReserve = ajouterMois(moisReserve, 1);
  const reserveDe = (id) => ajustements.filter((a) => a.charge_id === id && a.date < finReserve).reduce((s, a) => s + a.montant, 0)
    + cases.filter((x) => x.charge_id === id && x.etat === 'cote' && x.mois <= moisReserve).reduce((s, x) => s + x.montant - dejaPaye(x), 0)
    + cases.filter((x) => x.charge_id === id && x.etat === 'paye' && x.echeance_type !== 'jour' && x.mois <= moisReserve).reduce((s, x) => s + (x.prevu || 0), 0)
    - cases.filter((x) => x.charge_id === id && x.etat === 'paye' && x.echeance_type !== 'jour' && x.date_paiement < finReserve).reduce((s, x) => s + x.montant, 0);
  const reserveFuture = moisReserve > moisCourant;
  const caseReserve = (v) => el('span', { class: 'chiffre grille-reserve' + (v < 0 ? ' negatif' : '') + (reserveFuture ? ' prevision' : ''), text: eurosRonds(v) });
  const nonAttribue = ajustements.filter((a) => a.charge_id === null && a.date < finReserve).reduce((s, a) => s + a.montant, 0);

  // En-tête des colonnes : toucher un mois ouvre la vue Mois
  const entete = el('div', { class: 'grille-ligne fixes-ligne grille-entete' },
    el('span', { text: 'Charge' }), el('span', { class: 'a-droite', text: 'Prévu' }), el('span', { text: 'Échéance' }),
    ...mois.map((m, i) => el('button', {
      type: 'button', class: 'grille-mois' + (m === moisCourant ? ' courant' : ''), disabled: !moisPermis(m),
      'aria-label': 'Voir ' + nomMois(m), onclick: () => { fixes.mois = m; fixes.vue = 'mois'; dessinerFixes(); }
    }, MOIS_COURTS[i])),
    el('span', { class: 'a-droite', text: 'Réserve ' + MOIS_COURTS[Number(moisReserve.slice(5, 7)) - 1].toLowerCase(),
      title: 'Réserve de la charge à la fin de ' + nomMois(moisReserve).toLowerCase() }));

  const corps = [];
  let groupe = null;
  lignes.forEach((ligne) => {
    if (ligne.info.groupe !== groupe) {
      groupe = ligne.info.groupe;
      corps.push(el('div', { class: 'grille-groupe', text: groupe }));
    }
    const prevu = ligne.cases[moisCourant] || Object.values(ligne.cases)[0];
    corps.push(el('div', { class: 'grille-ligne fixes-ligne' },
      el('button', { type: 'button', class: 'grille-nom', text: ligne.info.nom, 'aria-label': 'Modifier ' + ligne.info.nom, onclick: () => feuilleModifier(prevu) }),
      el('span', { class: 'a-droite chiffre grille-prevu', text: euros(prevu.montant) }),
      el('span', { class: 'grille-echeance', text: texteEcheanceCourt(ligne.info) }),
      ...mois.map((m) => caseAnnee(ligne.cases[m])),
      caseReserve(reserveDe(ligne.info.charge_id))));
  });
  if (nonAttribue !== 0) {
    corps.push(el('div', { class: 'grille-ligne fixes-ligne' },
      el('span', { class: 'grille-nom', text: 'Non attribué' }), el('span'), el('span'),
      ...mois.map(() => el('span')), caseReserve(nonAttribue)));
  }

  const totaux = el('div', { class: 'grille-totaux' },
    ligneTotal('Payé', paye, 'bleu'),
    ligneTotal('Mis de côté', cote, 'orange'),
    ligneTotal('Réserve fin de mois', reserve, '', mois.map((m) => m > moisCourant)));

  remplir(c,
    enTete('Fixes', [choix, selecteur]),
    legende,
    lignes.length === 0
      ? el('p', { class: 'vide', text: 'Aucune charge cette année-là (l\'appli démarre en ' + nomMois(fixes.depart).toLowerCase() + ').' })
      : el('div', { class: 'carte grille-cadre' }, el('div', { class: 'grille fixes-grille' }, entete, ...corps, totaux)));
}

function caseAnnee(x) {
  if (!x) return el('span', { class: 'case vide-case', 'aria-hidden': 'true' });
  const paye = x.etat === 'paye';
  const partiel = dejaPaye(x);
  const enAttente = paye && fixes.aConfirmer === x.charge_id + '|' + x.mois;
  return el('button', {
    type: 'button',
    class: 'case ' + (paye ? 'payee' : partiel ? 'encours' : 'cote') + (enAttente ? ' a-confirmer' : ''),
    'aria-label': x.nom + ', ' + nomMois(x.mois) + ', ' + (partiel ? 'payé ' + euros(partiel) + ' sur ' + euros(x.montant) + ', en cours'
      : euros(x.montant) + ', ' + (paye ? 'payé' : 'mis de côté')) + (x.mois_echeance ? ', mois de l\'échéance' : '')
      + (notesDe(x) ? ', ' + notesDe(x) : ''),
    onclick: () => toucherCase(x)
  }, enAttente ? '?' : eurosRonds(partiel || x.montant), x.mois_echeance ? el('span', { class: 'point-echeance', 'aria-hidden': 'true' }) : null);
}

function ligneTotal(titre, valeurs, couleur, previsions = []) {
  return el('div', { class: 'grille-ligne fixes-ligne grille-total ' + couleur },
    el('span', { class: 'grille-nom', text: titre }), el('span'), el('span'),
    ...valeurs.map((v, i) => el('span', { class: 'chiffre' + (previsions[i] ? ' prevision' : ''), text: eurosRonds(v) })));
}
