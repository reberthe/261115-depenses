// Onglet Avoirs : argent libre = ce qu'on a − ce qui est déjà promis (aujourd'hui),
// détail de chaque carte, « On me doit », vérification des soldes et montants de départ.
// La vue Placements est dans placements.js.

const av = {
  vue: 'libre',         // 'libre' ou 'placements'
  annee: null,          // année affichée dans Placements
  placement: null,      // placement choisi dans Placements
  depart: null,         // date de départ de l'appli
  occupe: false,
  conteneur: null
};

ONGLETS.avoirs = {
  async afficher(conteneur) {
    av.conteneur = conteneur;
    if (!av.depart) {
      const p = await demander(client.from('parametres').select('date_depart').single());
      if (!p) return;
      av.depart = p.date_depart;
    }
    await dessinerAvoirs();
  }
};

// "2026-11-30" → "30 novembre 2026"
function dateLongue(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

async function dessinerAvoirs() {
  const c = av.conteneur;
  const choix = el('div', { class: 'segments', role: 'group', 'aria-label': 'Vue' },
    el('button', { type: 'button', 'aria-pressed': String(av.vue === 'libre'), onclick: () => { av.vue = 'libre'; dessinerAvoirs(); } }, 'Argent libre'),
    el('button', { type: 'button', 'aria-pressed': String(av.vue === 'placements'), onclick: () => { av.vue = 'placements'; dessinerAvoirs(); } }, 'Placements'));
  if (av.vue === 'placements') {
    await dessinerPlacements(c, choix); // placements.js
    return;
  }

  const [libre, comptes, personnes, fiches, rembours, releves, differe, verifications] = await Promise.all([
    demander(client.from('v_argent_libre').select('*').single()),
    demander(client.from('v_soldes_comptes').select('*').order('ordre').order('compte_id')),
    demander(client.from('v_soldes_personnes').select('*').order('ordre').order('personne_id')),
    demander(client.from('personnes').select('id, nom, type, debut, fin, ordre')),
    demander(client.from('remboursements').select('*').is('recu_le', null).order('date').order('id')),
    demander(client.from('v_releves_visa').select('carte, releve, total, etat')),
    demander(client.from('v_differe_en_attente').select('*')),
    demander(client.from('verifications').select('compte_id, date').order('date', { ascending: false }))
  ]);
  if ([libre, comptes, personnes, fiches, rembours, releves, differe, verifications].includes(null)) return;

  const moisCourant = moisDe(aujourdhui());
  const dansLibre = comptes.filter((x) => x.dans_argent_libre && (x.actif || x.solde !== 0));
  const somme = (liste, cle = 'solde') => liste.reduce((s, x) => s + x[cle], 0);

  // Rappel : rien vérifié ce mois-ci, et le débit Visa du mois est confirmé (ou il n'y en a pas)
  const verifieCeMois = verifications.some((v) => v.date >= moisCourant);
  const releveAvant = releves.filter((r) => r.releve === ajouterMois(moisCourant, -1));
  const debitFait = releveAvant.every((r) => r.etat === 'debite');
  const aVerifier = !verifieCeMois && debitFait;
  // Les deux boutons : dans l'en-tête sur iPad, sur une ligne à part sur iPhone (pas la place)
  const boutons = () => [
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleDeparts() }, 'Montants de départ'),
    el('button', { type: 'button', class: aVerifier ? 'bouton-alerte' : 'bouton-secondaire', onclick: () => feuilleVerifier(comptes, verifications) },
      aVerifier ? el('span', { class: 'point-alerte', 'aria-hidden': 'true' }) : null, 'Vérifier les soldes')];
  const entete = enTete('Avoirs', [choix, el('span', { class: 'aide av-date', text: 'au ' + dateLongue(aujourdhui()) })],
    [el('span', { class: 'av-boutons-larges' }, ...boutons())]);
  const boutonsEtroits = el('div', { class: 'boutons av-boutons-etroits' }, ...boutons());

  // Argent libre en grand, avec la barre « libre / déjà promis »
  const total = libre.ce_qu_on_a;
  const part = (x) => (total > 0 ? Math.max(0, Math.min(100, x / total * 100)) : 0).toFixed(1) + '%';
  const heros = el('section', { class: 'carte av-heros' },
    el('div', { class: 'av-libre' },
      el('div', { class: 'aide', text: 'Argent libre' }),
      el('div', { class: 'chiffre av-libre-chiffre' + (libre.argent_libre < 0 ? ' alerte' : ''), text: euros(libre.argent_libre) })),
    el('div', { class: 'av-barre-zone' },
      el('div', { class: 'av-barre', role: 'img', 'aria-label': 'Sur ' + euros(total) + ', ' + euros(libre.argent_libre) + ' libres et ' + euros(libre.deja_promis) + ' déjà promis' },
        el('span', { class: 'av-barre-libre', style: 'width:' + part(libre.argent_libre) }),
        el('span', { class: 'av-barre-promis', style: 'width:' + part(libre.deja_promis) })),
      el('div', { class: 'av-legende chiffre' },
        el('span', {}, el('span', { class: 'temoin av-t-libre' }), 'Libre ', el('strong', { text: euros(libre.argent_libre) })),
        el('span', {}, el('span', { class: 'temoin av-t-promis' }), 'Déjà promis ', el('strong', { text: euros(libre.deja_promis) })),
        el('span', { class: 'aide' }, 'sur ', el('strong', { text: euros(total) }), ' au total'))));

  // Ce qu'on a : 4 cartes
  const dettes = personnes.filter((p) => p.type === 'dette' && p.solde !== 0);
  const groupes = [
    { nom: 'Comptes', lignes: dansLibre.filter((x) => x.type === 'banque').map((x) => [x.nom, x.solde]) },
    { nom: 'Poches', lignes: dansLibre.filter((x) => x.type === 'poche').map((x) => [x.nom, x.solde]) },
    { nom: 'Bons d\'achat', lignes: dansLibre.filter((x) => x.type === 'bon').map((x) => [x.nom, x.solde]) },
    { nom: 'On me doit', lignes: [...dettes.map((p) => [p.nom, -p.solde]), ...rembours.map((r) => [r.libelle, r.montant])], doit: true }
  ];
  const cartesAvoir = el('div', { class: 'av-cartes' }, ...groupes.map((g) => {
    const tries = [...g.lignes].sort((a, b) => b[1] - a[1]);
    const reste = tries.length - 3;
    return el('button', { type: 'button', class: 'carte av-carte',
      onclick: () => (g.doit ? feuilleOnMeDoit(personnes, fiches, rembours, comptes) : feuilleListe(g.nom, tries)) },
      el('span', { class: 'av-carte-haut' }, el('span', { class: 'av-carte-nom', text: g.nom }), icone('droite', 16)),
      el('span', { class: 'chiffre av-carte-total', text: euros(g.lignes.reduce((s, l) => s + l[1], 0)) }),
      el('span', { class: 'av-apercu' }, ...tries.slice(0, 3).map(([nom, m]) =>
        el('span', { class: 'av-apercu-ligne chiffre' }, el('span', { class: 'av-apercu-nom', text: nom }), el('span', { text: euros(m) })))),
      el('span', { class: 'aide av-plus', text: (reste > 0 ? '+ ' + reste + ' autre' + (reste > 1 ? 's' : '') + ' · ' : '') + 'toucher pour tout voir' }));
  }));

  // Déjà promis : réserve, enveloppes, Visa, Visa Carrefour
  const enveloppes = personnes.filter((p) => {
    if (p.type !== 'enveloppe') return false;
    const f = fiches.find((x) => x.id === p.personne_id);
    return p.solde !== 0 || !f || f.debut === null; // une enveloppe vacances vide n'est pas affichée
  });
  const visa = releves.filter((r) => r.etat === 'en_cours' || r.etat === 'a_debiter');
  const promis = [
    ['Réserve des fixes', 'onglet Fixes', libre.reserve],
    ...enveloppes.map((p) => ['Enveloppe ' + p.nom, p.solde >= 0 ? 'il reste' : 'dépassée : compte en +', p.solde]),
    ['Visa', visa.some((r) => r.etat === 'a_debiter') ? 'relevé en cours + relevé à débiter' : 'relevé en cours', somme(visa, 'total')],
    ...(differe.length ? [['Visa Carrefour', 'en attente', somme(differe, 'total')]] : [])
  ];
  const cartesPromis = el('div', { class: 'av-promis' }, ...promis.map(([nom, info, m]) => el('div', { class: 'carte av-promis-carte' },
    el('span', { class: 'av-promis-nom', text: nom }),
    el('span', { class: 'chiffre av-promis-montant' + (m < 0 ? ' plus' : ''), text: (m < 0 ? '+ ' : '− ') + euros(Math.abs(m)) }),
    el('span', { class: 'aide', text: info }))));

  remplir(c, entete, boutonsEtroits, heros,
    el('h2', { class: 'sous-titre av-titre', text: 'Ce qu\'on a' }), cartesAvoir,
    el('h2', { class: 'sous-titre av-titre', text: 'Déjà promis' }), cartesPromis,
    libre.ce_qu_on_a === 0 ? el('p', { class: 'aide av-conseil', text: 'Tout est à 0 € ? Commence par « Montants de départ ».' }) : null);
}

// Liste complète d'une carte (comptes, poches, bons)
function feuilleListe(titre, lignes) {
  ouvrirFeuille(titre, el('section', { class: 'carte' },
    ...lignes.map(([nom, m]) => el('div', { class: 'av-ligne' }, el('span', { text: nom }), el('span', { class: 'chiffre', text: euros(m) }))),
    lignes.length === 0 ? el('p', { class: 'aide', text: 'Rien ici.' }) : null,
    el('div', { class: 'av-ligne av-ligne-total' }, el('strong', { text: 'Total' }),
      el('strong', { class: 'chiffre', text: euros(lignes.reduce((s, l) => s + l[1], 0)) }))));
}

async function ecrireAvoirs(requete, message) {
  if (av.occupe) return false;
  av.occupe = true;
  try {
    if (!await reussir(requete)) return false;
    fermerFeuille();
    afficherMessage(message);
    await dessinerAvoirs();
    return true;
  } finally {
    av.occupe = false;
  }
}

// ---------- On me doit : carnets de dettes et remboursements attendus ----------

function feuilleOnMeDoit(personnes, fiches, rembours, comptes) {
  // Tous les carnets de dettes encore ouverts (pas retirés), même quittes
  const ouverts = personnes.filter((p) => {
    const f = fiches.find((x) => x.id === p.personne_id);
    return p.type === 'dette' && f && f.fin === null;
  });
  ouvrirFeuille('On me doit',
    el('section', { class: 'carte' },
      el('div', { class: 'pour-haut' },
        el('h3', { text: 'Carnets de dettes' }),
        el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => feuilleNouvellePersonne(fiches) }, '+ Personne')),
      ouverts.length === 0 ? el('p', { class: 'aide', text: 'Aucun carnet.' }) : null,
      ...ouverts.map((p) => el('div', { class: 'av-ligne' },
        el('span', { text: p.solde < 0 ? p.nom + ' te doit' : p.solde > 0 ? 'Tu dois à ' + p.nom : p.nom + ' · quittes' }),
        p.solde !== 0 ? el('span', { class: 'chiffre', text: euros(Math.abs(p.solde)) }) : boutonRetirerPersonne(p))),
      el('p', { class: 'aide', text: 'Le détail de chaque carnet est dans Dépenses → Personnes. Un carnet se retire seulement quand on est quittes.' })),
    el('section', { class: 'carte' },
      el('div', { class: 'pour-haut' },
        el('h3', { text: 'Remboursements attendus' + (rembours.length ? ' · ' + euros(rembours.reduce((t, r) => t + r.montant, 0)) : '') }),
        el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => feuilleRemboursement(null) }, '+ Remboursement')),
      rembours.length === 0 ? el('p', { class: 'aide', text: 'Aucun remboursement attendu.' }) : null,
      ...rembours.map((r) => el('div', { class: 'av-ligne' },
        el('button', { type: 'button', class: 'av-lien', onclick: () => feuilleRemboursement(r) },
          el('span', { text: r.libelle }), el('span', { class: 'aide', text: ' · depuis le ' + jourCourt(r.date) })),
        el('span', { class: 'av-ligne-droite' },
          el('span', { class: 'chiffre', text: euros(r.montant) }),
          el('button', { type: 'button', class: 'bouton-principal petit', onclick: () => feuilleRecu(r, comptes) }, 'Reçu'))))));
}

// Nouveau carnet de dettes : une colonne de plus dans Dépenses → Personnes
function feuilleNouvellePersonne(fiches) {
  const champNom = el('input', { id: 'pers-nom', autocomplete: 'off', maxlength: '40', placeholder: 'Prénom' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    ...champ('pers-nom', 'Prénom', champNom),
    el('p', { class: 'aide', text: 'Un carnet de dettes, comme les autres : ce que tu paies pour cette personne, et ce qu\'elle te rembourse. '
      + 'Il apparaît dans Dépenses → Personnes. Une dette d\'avant le départ se tape dans « Montants de départ ».' }),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Ajouter'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = champNom.value.trim();
    if (!nom) { erreur.textContent = 'Donne un prénom.'; return; }
    const ordre = fiches.reduce((m, x) => Math.max(m, x.ordre), 0) + 1; // en dernier
    if (typeof dep !== 'undefined') dep.listes = null; // Dépenses relira la liste des personnes
    ecrireAvoirs(client.from('personnes').insert({ nom, type: 'dette', ordre }), 'Carnet « ' + nom + ' » ajouté');
  });
  ouvrirFeuille('Nouvelle personne', formulaire);
}

// Retirer un carnet quitte : il reste visible jusqu'à la fin du mois, puis disparaît (l'historique est gardé)
function boutonRetirerPersonne(p) {
  let confirme = false;
  const bouton = el('button', { type: 'button', class: 'bouton-danger petit', onclick: () => {
    if (!confirme) { confirme = true; bouton.textContent = 'Toucher encore'; return; }
    if (typeof dep !== 'undefined') dep.listes = null;
    ecrireAvoirs(client.from('personnes').update({ fin: moisDe(aujourdhui()) }).eq('id', p.personne_id), 'Carnet de ' + p.nom + ' retiré');
  } }, 'Retirer');
  return bouton;
}

function feuilleRemboursement(r) {
  const libelle = el('input', { id: 'remb-libelle', autocomplete: 'off', maxlength: '60', value: r ? r.libelle : '', placeholder: 'ex. Mutuelle, frais STIB' });
  const champMontant = el('input', { id: 'remb-montant', inputmode: 'decimal', autocomplete: 'off', value: r ? montantPourChamp(r.montant) : '' });
  const champDate = el('input', { id: 'remb-date', type: 'date', value: r ? r.date : aujourdhui() });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  let confirme = false;
  const supprimer = r ? el('button', { type: 'button', class: 'bouton-danger', onclick: (e) => {
    if (!confirme) { confirme = true; e.target.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireAvoirs(client.from('remboursements').delete().eq('id', r.id), 'Remboursement supprimé');
  } }, 'Supprimer') : null;
  const formulaire = el('form', { class: 'formulaire' },
    ...champ('remb-libelle', 'Qui doit rembourser, ou pourquoi', libelle),
    ...champ('remb-montant', 'Montant attendu (€)', champMontant),
    ...champ('remb-date', 'Depuis le', champDate),
    erreur, el('div', { class: 'boutons' }, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'), supprimer));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = libelle.value.trim();
    if (nom.length < 1 || nom.length > 60) { erreur.textContent = 'Libellé obligatoire (60 caractères maximum).'; return; }
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 60 ou 60,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    const ligne = { libelle: nom, montant, date: champDate.value };
    ecrireAvoirs(r ? client.from('remboursements').update(ligne).eq('id', r.id) : client.from('remboursements').insert(ligne),
      r ? 'Remboursement modifié' : 'Remboursement ajouté');
  });
  ouvrirFeuille(r ? 'Remboursement attendu' : 'Nouveau remboursement attendu', formulaire);
}

// Reçu : la rentrée est créée sur le compte choisi, et la ligne quitte « On me doit »
function feuilleRecu(r, comptes) {
  const banques = comptes.filter((x) => x.actif && x.type === 'banque');
  const compte = menu('recu-compte', [...banques, ...comptes.filter((x) => x.actif && x.type !== 'banque')].map((x) => [String(x.compte_id), x.nom]),
    banques[0] && banques[0].compte_id);
  const champDate = el('input', { id: 'recu-date', type: 'date', value: aujourdhui() });
  const champMontant = el('input', { id: 'recu-montant', inputmode: 'decimal', autocomplete: 'off', value: montantPourChamp(r.montant) });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: euros(r.montant) + ' attendus · ' + r.libelle + '. Une rentrée « ' + r.libelle + ' » est ajoutée dans l\'onglet Rentrées.' }),
    ...champ('recu-montant', 'Montant reçu (€)', champMontant),
    el('p', { class: 'aide', text: 'Moins que prévu ? Tape le vrai montant : le reste est abandonné et la ligne est close.' }),
    ...champ('recu-compte', 'Arrivé sur', compte), ...champ('recu-date', 'Date', champDate),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'C\'est reçu'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 18,50).'; return; }
    ecrireAvoirs(client.rpc('recevoir_remboursement', { p_id: r.id, p_compte_id: Number(compte.value), p_date: champDate.value || aujourdhui(),
      p_montant: montant }), r.libelle + ' : reçu ' + euros(montant));
  });
  ouvrirFeuille('Remboursement reçu', formulaire);
}

// ---------- Vérifier les soldes ----------

function feuilleVerifier(comptes, verifications) {
  const derniere = (id) => { const v = verifications.find((x) => x.compte_id === id); return v ? v.date : null; };
  const note = el('input', { id: 'verif-note', autocomplete: 'off', maxlength: '200', placeholder: 'ex. frais bancaires' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const lignes = [];

  const ligne = (x) => {
    const id = 'verif-' + x.compte_id;
    const saisie = el('input', { id, inputmode: 'decimal', autocomplete: 'off', placeholder: 'à taper', class: 'a-droite' });
    const ecart = el('span', { class: 'chiffre verif-ecart aide', text: 'pas tapé' });
    const voir = el('button', { type: 'button', class: 'bouton-secondaire petit', hidden: true,
      onclick: () => feuilleLignesCompte(x, derniere(x.compte_id)) }, 'Voir les lignes');
    saisie.addEventListener('input', () => {
      const m = lireMontantSigne(saisie.value);
      voir.hidden = true;
      ecart.className = 'chiffre verif-ecart aide';
      if (saisie.value.trim() === '') { ecart.textContent = 'pas tapé'; return; }
      if (m === null) { ecart.textContent = 'montant ?'; return; }
      const d = m - x.solde;
      ecart.textContent = d === 0 ? 'juste' : (d > 0 ? '+ ' : '− ') + euros(Math.abs(d));
      ecart.className = 'chiffre verif-ecart ' + (d === 0 ? 'juste' : 'ecart');
      voir.hidden = d === 0;
    });
    lignes.push({ compte: x, saisie });
    const der = derniere(x.compte_id);
    return el('div', { class: 'verif-ligne' },
      el('label', { for: id, class: 'verif-nom' }, x.nom, el('span', { class: 'aide bloc', text: der ? 'vérifié le ' + jourCourt(der) : 'jamais vérifié' })),
      el('span', { class: 'chiffre a-droite verif-calcule', text: euros(x.solde) }),
      saisie, ecart, voir);
  };
  const actifs = comptes.filter((x) => x.actif);
  const entete = el('div', { class: 'verif-ligne verif-titres' },
    el('span', { text: 'Compte' }), el('span', { class: 'a-droite', text: 'Calculé par l\'appli' }),
    el('span', { class: 'a-droite', text: 'Solde de la banque' }), el('span', { class: 'a-droite', text: 'Écart' }), el('span'));

  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Ouvre l\'appli de la banque et tape le solde affiché. Le bon moment : juste après la confirmation du débit Visa. Un écart devient une ligne d\'ajustement datée, avec la note : rien n\'est effacé.' }),
    el('section', { class: 'carte verif-table' }, entete, ...actifs.filter((x) => x.type === 'banque').map(ligne)),
    el('section', { class: 'carte verif-table' },
      el('h3', { text: 'Poches et bons (facultatif)' }),
      el('p', { class: 'aide', text: 'Même principe : compte ce qu\'il y a vraiment.' }),
      ...actifs.filter((x) => x.type !== 'banque').map(ligne)),
    el('section', { class: 'carte formulaire' }, ...champ('verif-note', 'Note pour les écarts', note)),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'));
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    erreur.textContent = '';
    const tapes = lignes.filter((l) => l.saisie.value.trim() !== '');
    const faux = tapes.find((l) => lireMontantSigne(l.saisie.value) === null);
    if (faux) { erreur.textContent = faux.compte.nom + ' : montant invalide (ex. 1234,56 ou -12,40).'; return; }
    if (tapes.length === 0) { erreur.textContent = 'Tape au moins un solde.'; return; }
    if (av.occupe) return;
    av.occupe = true;
    let ajustes = 0, faits = 0;
    try {
      for (const l of tapes) {
        const ecart = await demander(client.rpc('verifier_solde', {
          p_compte_id: l.compte.compte_id, p_solde_banque: lireMontantSigne(l.saisie.value), p_date: aujourdhui(), p_note: note.value.trim() || null
        }));
        if (ecart === null) break; // l'erreur est affichée ; les comptes déjà faits restent faits
        faits += 1;
        if (ecart !== 0) ajustes += 1;
      }
    } finally {
      av.occupe = false;
    }
    if (faits === 0) return;
    fermerFeuille();
    afficherMessage(faits + (faits > 1 ? ' comptes vérifiés' : ' compte vérifié') + (ajustes ? ', ' + ajustes + ' ajusté' + (ajustes > 1 ? 's' : '') : ''));
    await dessinerAvoirs();
  });
  ouvrirFeuille('Vérifier les soldes · ' + dateLongue(aujourdhui()), formulaire);
}

// Tout ce qui a touché un compte depuis sa dernière vérification
async function feuilleLignesCompte(compte, depuis) {
  let requete = client.from('v_mouvements_comptes').select('operation_id, date_effet, montant, type, note')
    .eq('compte_id', compte.compte_id).lte('date_effet', aujourdhui()).order('date_effet').order('operation_id');
  if (depuis) requete = requete.gt('date_effet', depuis);
  const lignes = await demander(requete);
  if (lignes === null) return;
  const noms = { depense: 'Dépense', rentree: 'Rentrée', virement: 'Transfert', retrait: 'Retrait', fixe: 'Fixe',
    debit_visa: 'Débit Visa', depart: 'Montant de départ', ajustement: 'Ajustement' };
  // La fenêtre de vérification est remplacée : on la rouvre ensuite depuis Avoirs
  ouvrirFeuille(compte.nom + ' · ' + (depuis ? 'depuis le ' + jourCourt(depuis) : 'depuis le départ'),
    el('section', { class: 'carte' },
      lignes.length === 0 ? el('p', { class: 'aide', text: 'Aucune ligne.' }) : null,
      ...lignes.map((o) => el('div', { class: 'av-ligne' },
        el('span', {}, el('span', { class: 'aide chiffre', text: jourCourt(o.date_effet) + '  ' }), o.note || noms[o.type] || o.type),
        el('span', { class: 'chiffre' + (o.montant > 0 ? ' plus-texte' : ''), text: eurosSigne(o.montant) })))),
    el('p', { class: 'aide', text: 'Une ligne manque ou est fausse ? Corrige-la dans son onglet, puis reviens vérifier.' }));
}

// ---------- Montants de départ ----------

async function feuilleDeparts() {
  const [comptes, personnes, departs, cartes] = await Promise.all([
    demander(client.from('comptes').select('id, nom, type, actif').order('ordre').order('id')),
    demander(client.from('personnes').select('id, nom, type').order('ordre').order('id')),
    demander(client.from('operations').select('compte_id, personne_id, carte_id, releve, montant').eq('type', 'depart')),
    demander(client.from('cartes').select('id, nom, mode, jour_fin').eq('mode', 'releve').order('id'))
  ]);
  if ([comptes, personnes, departs, cartes].includes(null)) return;
  const valeur = (cle, id) => { const d = departs.find((x) => x[cle] === id); return d ? d.montant : 0; };
  const champs = { comptes: [], personnes: [] };
  const erreur = el('p', { class: 'erreur', role: 'alert' });

  const ligneCompte = (x) => {
    const v = valeur('compte_id', x.id);
    const input = el('input', { id: 'dep-c-' + x.id, inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: '0', value: v ? montantPourChamp(v) : '' });
    champs.comptes.push({ x, input });
    return el('div', { class: 'depart-ligne' }, el('label', { for: 'dep-c-' + x.id, text: x.nom }), input);
  };
  const lignePersonne = (x) => {
    const v = valeur('personne_id', x.id);
    const sens = x.type === 'enveloppe'
      ? menu('dep-s-' + x.id, [['1', 'il reste'], ['-1', 'dépassé de']], v < 0 ? '-1' : '1')
      : menu('dep-s-' + x.id, [['-1', 'te doit'], ['1', 'tu lui dois']], v > 0 ? '1' : '-1');
    const input = el('input', { id: 'dep-p-' + x.id, inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: '0', value: v ? montantPourChamp(Math.abs(v)) : '' });
    champs.personnes.push({ x, input, sens });
    return el('div', { class: 'depart-ligne' }, el('label', { for: 'dep-p-' + x.id, text: x.nom }), sens, input);
  };
  const actifs = comptes.filter((x) => x.actif || valeur('compte_id', x.id) !== 0);

  // Visa : achats faits avant le départ et pas encore débités (deux relevés)
  const releveAvant = ajouterMois(av.depart, -1);   // ex. relevé de novembre (22/10 → 21/11)
  const releveDepart = moisDe(av.depart);            // ex. relevé de décembre (achats du 22 au 30/11)
  champs.visa = [];
  const ligneVisa = (carte, releve, texte) => {
    const d = departs.find((x) => x.carte_id === carte.id && x.releve === releve);
    const id = 'dep-v-' + carte.id + '-' + releve.slice(0, 7);
    const input = el('input', { id, inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: '0', value: d ? montantPourChamp(-d.montant) : '' });
    champs.visa.push({ carte, releve, texte, input });
    return el('div', { class: 'depart-ligne' }, el('label', { for: id, text: texte }), input);
  };
  const jourAvant = new Date(av.depart + 'T12:00:00Z'); jourAvant.setUTCDate(jourAvant.getUTCDate() - 1);
  const veille = jourCourt(jourAvant.toISOString().slice(0, 10));

  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'À taper une fois : ce qu\'il y avait au matin du ' + dateLongue(av.depart) + ' (jour de départ de l\'appli), avant toute dépense. Ces montants comptent tout de suite, et deviennent le « report » du premier mois. Un champ vide ou 0 efface le départ. Ensuite, une correction se fait avec « Vérifier les soldes ».' }),
    el('section', { class: 'carte formulaire' }, el('h3', { text: 'Comptes' }), ...actifs.filter((x) => x.type === 'banque').map(ligneCompte)),
    el('section', { class: 'carte formulaire' }, el('h3', { text: 'Poches et bons d\'achat' }), ...actifs.filter((x) => x.type !== 'banque').map(ligneCompte)),
    el('section', { class: 'carte formulaire' }, el('h3', { text: 'Enveloppes et carnets de dettes' }),
      el('p', { class: 'aide', text: 'Le report de chacun au départ (comme la ligne « Report » de l\'Excel).' }),
      ...personnes.map(lignePersonne)),
    ...cartes.map((c) => el('section', { class: 'carte formulaire' }, el('h3', { text: c.nom + ' : achats avant le départ' }),
      el('p', { class: 'aide', text: 'Le total des achats pas encore débités au départ, sans les attribuer à quelqu\'un. '
        + 'Ne le tape pas si ces achats sont déjà encodés un par un (ils compteraient deux fois). Ensuite, confirme le débit dans Dépenses → Poches.' }),
      ligneVisa(c, releveAvant, 'Relevé ' + deMois(releveAvant) + ' (pas encore débité au départ)'),
      ligneVisa(c, releveDepart, 'Achats du ' + (c.jour_fin + 1) + ' au ' + veille + ' (relevé ' + deMois(releveDepart) + ')'))),
    el('section', { class: 'carte formulaire' }, el('h3', { text: 'Réserve des fixes' }),
      el('p', { class: 'aide', text: 'Elle se tape maintenant charge par charge : onglet Fixes → « Réserve de départ ».' })),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer les montants de départ'));

  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.textContent = '';
    const lire = (input, signe) => (input.value.trim() === '' ? 0 : (signe ? lireMontantSigne(input.value) : lireMontant(input.value)));
    const pComptes = [];
    for (const { x, input } of champs.comptes) {
      const m = lire(input, true);
      if (m === null) { erreur.textContent = x.nom + ' : montant invalide (ex. 4812,30 ou -12,40).'; return; }
      pComptes.push({ id: x.id, montant: m });
    }
    const pPersonnes = [];
    for (const { x, input, sens } of champs.personnes) {
      const m = lire(input, false);
      if (m === null) { erreur.textContent = x.nom + ' : montant invalide (ex. 351,44).'; return; }
      pPersonnes.push({ id: x.id, montant: m * Number(sens.value) });
    }
    const pVisa = [];
    for (const { carte, releve, texte, input } of champs.visa) {
      const m = lire(input, false);
      if (m === null) { erreur.textContent = carte.nom + ', ' + texte + ' : montant invalide (ex. 450,20).'; return; }
      pVisa.push({ carte_id: carte.id, releve, montant: m });
    }
    // p_reserve null : la réserve des fixes n'est plus touchée ici (elle se tape par charge, dans Fixes)
    ecrireAvoirs(client.rpc('enregistrer_departs', { p_comptes: pComptes, p_personnes: pPersonnes, p_reserve: null, p_visa: pVisa }),
      'Montants de départ enregistrés');
  });
  ouvrirFeuille('Montants de départ', formulaire);
}
