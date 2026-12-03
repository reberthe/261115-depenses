// Onglet Dépenses, vue Poches : soldes des poches et des bons, mouvements, retraits et transferts,
// relevés Visa (avec la confirmation du débit) et Visa Carrefour en attente.

async function dessinerPoches(c, entete, suivant) {
  const listes = await listesDepenses();
  if (!listes) return;
  // Les poches d'abord, puis les bons d'achat
  const poches = [...listes.comptes.filter((x) => x.type === 'poche' && x.actif), ...listes.comptes.filter((x) => x.type === 'bon' && x.actif)];
  // « + Poche » en haut, à côté de « + Dépense »
  entete.querySelector('.entete-droite').prepend(
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleNouvellePoche(listes) }, '+ Poche'));
  if (poches.length === 0) {
    remplir(c, entete, el('p', { class: 'vide', text: 'Aucune poche.' }));
    return;
  }
  if (!dep.poche) dep.poche = Number(lireMemoire('depenses_poche')) || null;
  const choisie = poches.find((x) => x.id === dep.poche) || poches[0];
  const moisCourant = moisDe(aujourdhui());
  const cartesReleve = listes.cartes.filter((x) => x.mode === 'releve');
  const releves = [dep.mois, suivant]; // relevé qui finit ce mois-ci, puis le suivant

  const [mouvements, lignes, achats, debits, attente] = await Promise.all([
    // Tout ce qui a touché les poches jusqu'à la fin du mois affiché (pour les soldes)
    demanderTout(() => client.from('v_mouvements_comptes').select('compte_id, date_effet, montant')
      .in('compte_id', poches.map((x) => x.id)).lt('date_effet', suivant).order('date_effet').order('operation_id')),
    demander(client.from('operations').select(COLONNES_OP).eq('compte_id', choisie.id).eq('statut', 'confirme')
      .gte('date', dep.mois).lt('date', suivant).order('date').order('id')),
    cartesReleve.length === 0 ? [] : demander(client.from('operations').select(COLONNES_OP)
      .in('carte_id', cartesReleve.map((x) => x.id)).in('releve', releves).in('type', ['depense', 'fixe'])
      .eq('statut', 'confirme').order('date').order('id')),
    cartesReleve.length === 0 ? [] : demander(client.from('operations').select('id, date, montant, statut, carte_id, releve')
      .eq('type', 'debit_visa').in('carte_id', cartesReleve.map((x) => x.id)).eq('releve', dep.mois)),
    demander(client.from('v_differe_en_attente').select('*'))
  ]);
  if (mouvements === null || lignes === null || achats === null || debits === null || attente === null) return;

  // L'autre côté des retraits et transferts (pour écrire « vers … » ou « depuis … »)
  const groupes = [...new Set(lignes.filter((o) => o.groupe).map((o) => o.groupe))];
  let autres = [];
  if (groupes.length > 0) {
    autres = await demander(client.from('operations').select('id, groupe, compte_id').in('groupe', groupes));
    if (autres === null) return;
  }

  // Soldes : fin du mois affiché, ou aujourd'hui pour le mois en cours
  const jusque = dep.mois === moisCourant ? aujourdhui() : null;
  const soldeDe = (id, avant = null) => mouvements
    .filter((m) => m.compte_id === id && (avant ? m.date_effet < avant : (!jusque || m.date_effet <= jusque)))
    .reduce((s, m) => s + m.montant, 0);
  const total = poches.reduce((s, x) => s + soldeDe(x.id), 0);

  const cartes = el('div', { class: 'poches-cartes' },
    ...poches.map((x) => el('button', {
      type: 'button', class: 'carte poche-carte', 'aria-pressed': String(x.id === choisie.id),
      onclick: () => { dep.poche = x.id; ecrireMemoire('depenses_poche', String(x.id)); dessinerDepenses(); }
    }, el('span', { class: 'poche-nom', text: x.nom }), el('span', { class: 'chiffre poche-solde', text: euros(soldeDe(x.id)) }))),
    el('div', { class: 'poche-carte poche-total' },
      el('span', { class: 'poche-nom', text: 'Total hors banque' }), el('span', { class: 'chiffre poche-solde', text: euros(total) })));

  const actions = el('div', { class: 'boutons poches-actions' },
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleTransfert('retrait', listes, choisie) }, 'Retrait au distributeur'),
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleTransfert('transfert', listes, choisie) }, 'Transfert'));

  // Mouvements de la poche choisie
  const report = soldeDe(choisie.id, dep.mois);
  const detail = el('section', { class: 'carte poche-detail' },
    el('div', { class: 'detail-haut' },
      el('div', {},
        el('h2', { text: choisie.nom + ' · ' + nomDuMois(Number(dep.mois.slice(5, 7))) }),
        el('div', { class: 'aide', text: 'Chaque ligne vient d\'une dépense, d\'une rentrée, d\'un retrait ou d\'un transfert.' })),
      el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => feuilleRetirerPoche(choisie) }, 'Retirer cette poche')),
    el('div', { class: 'ticket ticket-fixe' },
      el('span', { class: 'aide chiffre', text: '' }),
      el('span', { class: 'ticket-note', text: 'Report ' + deMois(ajouterMois(dep.mois, -1)) }),
      el('span', { class: 'ticket-moyen', text: '' }),
      el('span', { class: 'chiffre a-droite ticket-montant', text: (report < 0 ? '− ' : '') + euros(Math.abs(report)) })),
    ...lignes.map((o) => ligneMouvement(o, listes, autres)),
    lignes.length === 0 ? el('p', { class: 'aide detail-bas', text: 'Aucun mouvement ce mois-ci.' }) : null);

  const cote = el('div', { class: 'poches-cote' },
    ...cartesReleve.map((carte) => panneauReleve(carte, achats.filter((o) => o.carte_id === carte.id),
      debits.find((d) => d.carte_id === carte.id), listes)),
    ...listes.cartes.filter((x) => x.mode === 'differe').map((carte) =>
      panneauDiffere(carte, attente.find((a) => a.carte_id === carte.id))));

  remplir(c, entete, cartes, actions, el('div', { class: 'poches' }, detail, cote));
}

// « Jérôme », « Maison › Bouffe », « vers Liquide Régine »…
function pourDe(o, listes, autres = []) {
  if (o.personne_id) { const p = listes.personnes.find((x) => x.id === o.personne_id); return p ? p.nom : ''; }
  if (o.categorie_id) { const cat = listes.categories.find((x) => x.id === o.categorie_id); return 'Maison › ' + (cat ? cat.nom : ''); }
  if (o.groupe) {
    const autre = autres.find((x) => x.groupe === o.groupe && x.id !== o.id);
    const compte = autre && listes.comptes.find((x) => x.id === autre.compte_id);
    return compte ? (o.montant < 0 ? 'vers ' : 'depuis ') + compte.nom : '';
  }
  if (o.type === 'fixe') return 'Fixes';
  if (o.type === 'depart') return 'départ';
  return '';
}

function ligneMouvement(o, listes, autres) {
  const pour = pourDe(o, listes, autres);
  return el('button', {
    type: 'button', class: 'ticket',
    onclick: () => {
      if (o.type === 'depense') feuilleDepense(o);
      else if (o.groupe) feuilleSupprimerTransfert(o, pour);
      else afficherMessage(o.type === 'fixe' ? 'Ce paiement se corrige dans l\'onglet Fixes.' : 'Cette ligne se corrige dans l\'onglet Avoirs.');
    }
  },
    el('span', { class: 'aide chiffre', text: jourCourt(o.date) }),
    el('span', { class: 'ticket-note', text: libelleDe(o) }),
    el('span', { class: 'ticket-moyen', text: pour }),
    el('span', { class: 'chiffre a-droite ticket-montant' + (o.montant > 0 ? ' plus' : ''), text: eurosSigne(o.montant) }));
}

// ---------- Retrait et transfert : deux lignes enregistrées d'un coup ----------

function feuilleTransfert(sorte, listes, choisie) {
  const actifs = listes.comptes.filter((x) => x.actif);
  const options = [...actifs.filter((x) => x.type === 'banque'), ...actifs.filter((x) => x.type !== 'banque')].map((x) => [String(x.id), x.nom]);
  const premiereBanque = actifs.find((x) => x.type === 'banque');
  const autrePoche = actifs.find((x) => x.type !== 'banque' && x.id !== choisie.id);
  const de = menu('tr-de', options, sorte === 'retrait' ? (premiereBanque && premiereBanque.id) : choisie.id);
  const vers = menu('tr-vers', options, sorte === 'retrait' ? choisie.id : (autrePoche && autrePoche.id));
  const champMontant = el('input', { id: 'tr-montant', inputmode: 'decimal', autocomplete: 'off' });
  const champDate = el('input', { id: 'tr-date', type: 'date', value: aujourdhui() });
  const champNote = el('input', { id: 'tr-note', autocomplete: 'off', maxlength: '200' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    ...champ('tr-de', 'De', de), ...champ('tr-vers', 'Vers', vers),
    ...champ('tr-montant', 'Montant (€)', champMontant), ...champ('tr-date', 'Date', champDate),
    ...champ('tr-note', 'Note (facultatif)', champNote),
    el('p', { class: 'aide', text: 'Deux lignes sont créées ensemble : − sur « De », + sur « Vers ». Sert aussi pour un virement entre deux comptes.' }),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 100 ou 100,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    if (de.value === vers.value) { erreur.textContent = '« De » et « Vers » doivent être différents.'; return; }
    const compteDe = actifs.find((x) => String(x.id) === de.value);
    const compteVers = actifs.find((x) => String(x.id) === vers.value);
    // D'une banque vers une poche : c'est un retrait ; le reste est un transfert
    const type = compteDe.type === 'banque' && compteVers.type !== 'banque' ? 'retrait' : 'virement';
    const groupe = crypto.randomUUID();
    const commun = { date: champDate.value, type, groupe, note: champNote.value.trim() || null };
    ecrireDepense(client.from('operations').insert([
      { ...commun, compte_id: compteDe.id, montant: -montant },
      { ...commun, compte_id: compteVers.id, montant }
    ]), (type === 'retrait' ? 'Retrait' : 'Transfert') + ' enregistré');
  });
  ouvrirFeuille(sorte === 'retrait' ? 'Retrait au distributeur' : 'Transfert', formulaire);
}

// Un retrait ou un transfert se supprime (les deux lignes ensemble), puis se refait
function feuilleSupprimerTransfert(o, pour) {
  let confirme = false;
  const bouton = el('button', { type: 'button', class: 'bouton-danger', onclick: () => {
    if (!confirme) { confirme = true; bouton.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireDepense(client.from('operations').delete().eq('groupe', o.groupe), libelleDe(o) + ' supprimé');
  } }, 'Supprimer (les deux lignes)');
  ouvrirFeuille(libelleDe(o),
    el('section', { class: 'carte formulaire' },
      el('p', { style: 'margin:0', text: euros(Math.abs(o.montant)) + ' · ' + pour + ' · le ' + jourCourt(o.date) }),
      el('p', { class: 'aide', text: 'Pour le corriger : supprime-le, puis refais-le avec le bon montant.' })),
    bouton);
}

// ---------- Ajouter ou retirer une poche ----------

function feuilleNouvellePoche(listes) {
  const champNom = el('input', { id: 'po-nom', autocomplete: 'off', maxlength: '60', placeholder: 'ex. Liquide vacances' });
  const choixType = menu('po-type', [['poche', 'Poche'], ['bon', 'Bon d\'achat']], 'poche');
  const caseLibre = el('input', { type: 'checkbox', id: 'po-libre', checked: true });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    ...champ('po-nom', 'Nom', champNom), ...champ('po-type', 'Sorte', choixType),
    el('label', { class: 'case-a-cocher' }, caseLibre, 'Compte dans l\'argent libre'),
    el('p', { class: 'aide', text: 'L\'argent déjà dedans se tape dans Avoirs → « Montants de départ », ou s\'ajoute avec un transfert.' }),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Ajouter'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = champNom.value.trim();
    if (!nom) { erreur.textContent = 'Donne un nom à la poche.'; return; }
    // Rangée en dernier dans sa sorte
    const memes = listes.comptes.filter((x) => x.type === choixType.value);
    const ordre = memes.reduce((m, x) => Math.max(m, x.ordre), 0) + 1;
    dep.poche = null;
    oublierListesComptes();
    ecrireDepense(client.from('comptes').insert({ nom, type: choixType.value, dans_argent_libre: caseLibre.checked, ordre }),
      (choixType.value === 'bon' ? 'Bon d\'achat' : 'Poche') + ' « ' + nom + ' » ajouté' + (choixType.value === 'bon' ? '' : 'e'));
  });
  ouvrirFeuille('Nouvelle poche', formulaire);
}

// Les onglets Rentrées et Fixes gardent leur liste de comptes en mémoire : on l'oublie pour qu'elle soit relue
function oublierListesComptes() {
  rent.listes = null;
  fixes.listes = null;
}

// Retirer = cacher (l'historique reste). Refusé tant qu'il reste de l'argent dedans.
async function feuilleRetirerPoche(poche) {
  const mouvements = await demanderTout(() => client.from('v_mouvements_comptes').select('montant')
    .eq('compte_id', poche.id).order('operation_id'));
  if (mouvements === null) return;
  const solde = mouvements.reduce((s, m) => s + m.montant, 0);
  if (solde !== 0) {
    ouvrirFeuille('Retirer ' + poche.nom,
      el('section', { class: 'carte formulaire' },
        el('p', { style: 'margin:0', text: 'Il reste ' + euros(solde) + ' dans « ' + poche.nom + ' ».' }),
        el('p', { class: 'aide', text: 'Vide-la d\'abord avec un transfert (bouton « Transfert »), puis reviens ici.' })));
    return;
  }
  let confirme = false;
  const bouton = el('button', { type: 'button', class: 'bouton-danger', onclick: () => {
    if (!confirme) { confirme = true; bouton.textContent = 'Toucher encore pour retirer'; return; }
    dep.poche = null;
    oublierListesComptes();
    ecrireDepense(client.from('comptes').update({ actif: false }).eq('id', poche.id), '« ' + poche.nom + ' » retiré' + (poche.type === 'bon' ? '' : 'e'));
  } }, 'Retirer « ' + poche.nom + ' »');
  ouvrirFeuille('Retirer ' + poche.nom,
    el('section', { class: 'carte formulaire' },
      el('p', { style: 'margin:0', text: 'La poche est vide.' }),
      el('p', { class: 'aide', text: 'Elle disparaît des écrans, mais ses lignes passées sont gardées.' })),
    bouton);
}

// ---------- Visa : relevé du mois et relevé suivant ----------

function panneauReleve(carte, achats, debit, listes) {
  const releve = dep.mois;
  const suivant = ajouterMois(dep.mois, 1);
  const enCours = releveCalcule(carte, aujourdhui());
  const jourFin = String(carte.jour_fin).padStart(2, '0');
  const du = jourCourt(ajouterMois(releve, -1).slice(0, 8) + String(carte.jour_fin + 1).padStart(2, '0'));
  const au = jourCourt(releve.slice(0, 8) + jourFin);
  const ceux = achats.filter((o) => o.releve === releve);
  const apres = achats.filter((o) => o.releve === suivant);
  const totalDe = (liste) => liste.reduce((s, o) => s - o.montant, 0);
  const debitMois = nomDuMois(Number(suivant.slice(5, 7)));

  let etatDebit = null;
  if (debit && debit.statut === 'a_confirmer') {
    etatDebit = el('button', { type: 'button', class: 'bouton-principal', onclick: () => feuilleConfirmerDebit(carte, debit, totalDe(ceux)) }, 'Confirmer le débit');
  } else if (debit) {
    etatDebit = el('span', { class: 'aide', text: 'Débité le ' + jourCourt(debit.date) + ' : ' + euros(-debit.montant) });
  }

  const ligne = (o) => el('button', {
    type: 'button', class: 'visa-ligne',
    onclick: () => o.type === 'depense' ? feuilleDepense(o) : afficherMessage('Ce paiement se corrige dans l\'onglet Fixes.')
  },
    el('span', { class: 'aide chiffre visa-date', text: jourCourt(o.date) }),
    el('span', { class: 'visa-texte' }, el('span', { class: 'ticket-note', text: libelleDe(o) }), el('span', { class: 'aide', text: pourDe(o, listes) })),
    el('span', { class: 'chiffre ticket-montant' + (o.montant > 0 ? ' plus' : ''), text: o.montant > 0 ? '+ ' + euros(o.montant) : euros(-o.montant) }));

  return el('section', { class: 'carte visa' },
    el('div', { class: 'visa-haut' },
      el('div', {},
        el('div', { class: 'visa-titre', text: carte.nom + ' · relevé ' + deMois(releve) + (releve === enCours ? ' (en cours)' : '') }),
        el('div', { class: 'aide', text: 'achats du ' + du + ' au ' + au + ' · débité début ' + debitMois }),
        el('div', { class: 'chiffre visa-total', text: euros(totalDe(ceux)) })),
      etatDebit),
    el('div', { class: 'visa-lignes' },
      ceux.length === 0 ? el('p', { class: 'aide', text: 'Aucun achat sur ce relevé.' }) : null,
      ...ceux.map(ligne)),
    el('div', { class: 'visa-suivant' },
      el('div', { class: 'visa-suivant-haut' },
        el('strong', { text: (suivant === enCours ? 'En cours · ' : '') + 'relevé ' + deMois(suivant) }),
        el('strong', { class: 'chiffre', text: euros(totalDe(apres)) })),
      el('div', { class: 'aide', text: 'achats à partir du ' + jourCourt(releve.slice(0, 8) + String(carte.jour_fin + 1).padStart(2, '0')) + ' · débité début ' + nomDuMois(Number(ajouterMois(suivant, 1).slice(5, 7))) }),
      ...apres.map(ligne)),
    el('p', { class: 'aide visa-bas', text: 'Le relevé en cours, et le relevé clôturé tant que son débit n\'est pas confirmé, sont retirés de l\'argent libre (onglet Avoirs).' }));
}

// Confirmer le débit : on propose le total actuel du relevé (il a pu changer depuis que le débit a été préparé)
function feuilleConfirmerDebit(carte, debit, totalActuel) {
  const champMontant = el('input', { id: 'deb-montant', inputmode: 'decimal', autocomplete: 'off', value: montantPourChamp(totalActuel) });
  const champDate = el('input', { id: 'deb-date', type: 'date', value: debit.date });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Total actuel du relevé : ' + euros(totalActuel) + '. Préparé le ' + jourCourt(debit.date) + ' : ' + euros(-debit.montant) + '. Mets le montant lu sur le compte.' }),
    ...champ('deb-montant', 'Montant débité (€)', champMontant),
    ...champ('deb-date', 'Date du débit', champDate),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Confirmer le débit'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 1234,56).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    ecrireDepense(client.from('operations').update({ statut: 'confirme', montant: -montant, date: champDate.value }).eq('id', debit.id),
      'Débit ' + carte.nom + ' confirmé');
  });
  ouvrirFeuille('Débit ' + carte.nom + ' · relevé ' + deMois(debit.releve), formulaire);
}

// ---------- Visa Carrefour : achats pas encore débités ----------

function panneauDiffere(carte, attente) {
  const nb = attente ? attente.nb : 0;
  return el('section', { class: 'carte differe' },
    el('span', { class: 'visa-texte' },
      el('span', { class: 'aide', text: carte.nom + ' · débitée ~' + carte.delai_jours + ' jours après l\'achat' }),
      el('span', {},
        el('strong', { class: 'chiffre differe-total', text: euros(attente ? attente.total : 0) }),
        el('span', { class: 'aide', text: nb > 0 ? '  en attente jusqu\'au ' + jourCourt(attente.jusqu_au) : '  rien en attente' }))),
    nb > 0 ? el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => feuilleAttente(carte) }, 'Voir') : null);
}

async function feuilleAttente(carte) {
  // Achats des "délai" derniers jours : pas encore débités
  const d = new Date(aujourdhui() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - carte.delai_jours);
  const depuis = d.toISOString().slice(0, 10);
  const achats = await demander(client.from('operations').select(COLONNES_OP).eq('carte_id', carte.id)
    .in('type', ['depense', 'fixe']).eq('statut', 'confirme').gt('date', depuis).lte('date', aujourdhui()).order('date').order('id'));
  if (achats === null) return;
  const listes = await listesDepenses();
  if (!listes) return;
  const debitLe = (date) => {
    const x = new Date(date + 'T12:00:00Z');
    x.setUTCDate(x.getUTCDate() + carte.delai_jours);
    return jourCourt(x.toISOString().slice(0, 10));
  };
  ouvrirFeuille(carte.nom + ' · en attente',
    el('section', { class: 'carte' },
      ...achats.map((o) => el('div', { class: 'visa-ligne' },
        el('span', { class: 'aide chiffre visa-date', text: jourCourt(o.date) }),
        el('span', { class: 'visa-texte' }, el('span', { class: 'ticket-note', text: libelleDe(o) }),
          el('span', { class: 'aide', text: pourDe(o, listes) + ' · débité vers le ' + debitLe(o.date) })),
        el('span', { class: 'chiffre ticket-montant', text: euros(-o.montant) })))),
    el('p', { class: 'aide', text: 'Rien à cocher : chaque achat sort tout seul du compte à la date prévue.' }));
}
