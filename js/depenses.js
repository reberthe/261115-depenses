// Onglet Dépenses : vues Personnes et Maison, fenêtre « + Dépense », enveloppe Vacances (anciennes).
// La vue Poches est dans poches.js, la vue Voyages dans voyages.js.

const dep = {
  vue: 'personnes',     // 'personnes', 'maison', 'poches' ou 'voyages' (voyages.js)
  voyage: null,         // voyage ouvert dans la vue Voyages
  voyageCategorie: null, // catégorie ouverte dans ce voyage (null = tout le voyage)
  mois: null,           // mois affiché, "AAAA-MM-01"
  depart: null,         // date de départ de l'appli
  listes: null,         // comptes, cartes, personnes, catégories
  mobile: null,         // personne affichée sur iPhone (une colonne à la fois)
  categorie: null,      // catégorie ouverte dans la vue Maison
  poche: null,          // poche ouverte dans la vue Poches
  occupe: false,        // un enregistrement est en cours
  conteneur: null
};

// Colonnes lues pour une ligne (dépense, versement, retrait…)
const COLONNES_OP = 'id, date, montant, type, statut, compte_id, carte_id, releve, personne_id, categorie_id, note, groupe, auto_cle, voyage_id, voyage_categorie_id';

ONGLETS.depenses = {
  async afficher(conteneur) {
    dep.conteneur = conteneur;
    if (!dep.mois) dep.mois = moisDe(aujourdhui());
    if (!dep.depart) {
      const p = await demander(client.from('parametres').select('date_depart').single());
      dep.depart = p ? p.date_depart : dep.mois;
    }
    await dessinerDepenses();
  }
};

// Entre le mois de départ et décembre de l'année prochaine (comme la base)
function moisPermisDep(mois) {
  const fin = (Number(aujourdhui().slice(0, 4)) + 1) + '-12-01';
  return mois >= dep.depart && mois <= fin;
}

// Listes pour les menus et les noms (gardées pendant la session)
async function listesDepenses() {
  if (dep.listes) return dep.listes;
  const [comptes, cartes, personnes, categories, charges, voyages, voyageCategories] = await Promise.all([
    demander(client.from('comptes').select('id, nom, type, actif, ordre').order('ordre').order('id')),
    demander(client.from('cartes').select('id, nom, mode, jour_fin, delai_jours').order('id')),
    demander(client.from('personnes').select('id, nom, type, debut, fin').order('ordre').order('id')),
    demander(client.from('categories').select('id, nom, actif').order('ordre').order('id')),
    demander(client.from('charges').select('id, nom, groupe, ordre, fin').order('ordre').order('id')),
    demander(client.from('voyages').select('id, nom, debut, fin').order('debut', { ascending: false }).order('id')),
    demander(client.from('voyage_categories').select('id, nom, ordre').order('ordre').order('id'))
  ]);
  if (!comptes || !cartes || !personnes || !categories || !charges || !voyages || !voyageCategories) return null;
  dep.listes = { comptes, cartes, personnes, categories, charges, voyages, voyageCategories };
  return dep.listes;
}

// "octobre" → "d'octobre", "novembre" → "de novembre"
function deMois(mois) {
  const nom = nomDuMois(Number(mois.slice(5, 7)));
  return (/^[aeiouéh]/.test(nom) ? 'd\'' : 'de ') + nom;
}

// 1240 → "+ 12,40 €" ; -1240 → "− 12,40 €"
function eurosSigne(centimes) {
  return (centimes >= 0 ? '+ ' : '− ') + euros(Math.abs(centimes));
}

async function dessinerDepenses() {
  const c = dep.conteneur;
  const choix = el('div', { class: 'segments', role: 'group', 'aria-label': 'Vue' },
    ...[['personnes', 'Personnes'], ['maison', 'Maison'], ['poches', 'Poches'], ['voyages', 'Voyages']].map(([v, t]) =>
      el('button', { type: 'button', 'aria-pressed': String(dep.vue === v), onclick: () => { dep.vue = v; dessinerDepenses(); } }, t)));
  const precedent = ajouterMois(dep.mois, -1);
  const suivant = ajouterMois(dep.mois, 1);
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois précédent', disabled: !moisPermisDep(precedent),
      onclick: () => { dep.mois = precedent; dessinerDepenses(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte' }, nomMois(dep.mois)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois suivant', disabled: !moisPermisDep(suivant),
      onclick: () => { dep.mois = suivant; dessinerDepenses(); } }, icone('droite')));
  const ajouter = el('button', { type: 'button', class: 'bouton-fonce', onclick: () => feuilleDepense(null) }, '+ Dépense');
  // « + Vacances » est remplacé par la vue Voyages (les enveloppes déjà créées restent modifiables)
  const entete = enTete('Dépenses', [choix, selecteur], [ajouter]);

  if (dep.vue === 'voyages') {
    await dessinerVoyages(c, choix, ajouter); // voyages.js
    return;
  }

  if (dep.vue === 'maison') {
    await dessinerMaison(c, entete, suivant);
    return;
  }
  if (dep.vue === 'poches') {
    await dessinerPoches(c, entete, suivant);
    return;
  }

  const [colonnes, operations, listes] = await Promise.all([
    demander(client.from('v_personnes_mois').select('*').eq('mois', dep.mois).order('ordre').order('personne_id')),
    demander(client.from('operations')
      .select(COLONNES_OP)
      .not('personne_id', 'is', null).eq('statut', 'confirme')
      .gte('date', dep.mois).lt('date', suivant).order('date').order('id')),
    listesDepenses()
  ]);
  if (colonnes === null || operations === null || listes === null) return;
  if (colonnes.length === 0) {
    remplir(c, entete, el('p', { class: 'vide', text: 'Aucune personne ce mois-là.' }));
    return;
  }

  // Sur iPhone : une colonne à la fois, choisie avec ces boutons
  if (!colonnes.some((p) => p.personne_id === dep.mobile)) dep.mobile = colonnes[0].personne_id;
  const choixMobile = el('div', { class: 'dep-choix', role: 'group', 'aria-label': 'Personne affichée' },
    ...colonnes.map((p) => el('button', {
      type: 'button', class: 'puce', 'aria-pressed': String(p.personne_id === dep.mobile),
      onclick: () => { dep.mobile = p.personne_id; dessinerDepenses(); }
    }, p.nom)));

  remplir(c, entete, choixMobile,
    el('div', { class: 'personnes' },
      ...colonnes.map((p) => colonnePersonne(p, operations.filter((o) => o.personne_id === p.personne_id), listes))));
}

function colonnePersonne(p, lignes, listes) {
  let etiquette, alerte;
  if (p.type === 'enveloppe') {
    etiquette = p.solde_fin >= 0 ? 'Il reste' : 'Dépassé de';
    alerte = p.solde_fin < 0;
  } else {
    etiquette = p.solde_fin < 0 ? p.nom + ' te doit' : p.solde_fin > 0 ? 'Tu dois à ' + p.nom : 'Quittes';
    alerte = p.solde_fin < 0;
  }
  const fiche = listes.personnes.find((x) => x.id === p.personne_id);
  const vacances = fiche && fiche.debut !== null; // enveloppe pour quelques mois
  return el('section', { class: 'carte personne' + (p.personne_id === dep.mobile ? '' : ' cachee-mobile') },
    el('div', { class: 'personne-haut' },
      vacances
        ? el('button', { type: 'button', class: 'personne-titre', 'aria-label': 'Modifier ' + p.nom, onclick: () => feuilleVacances(fiche) },
            el('h2', { text: p.nom }), icone('points', 18))
        : el('h2', { text: p.nom }),
      el('span', { class: 'badge ' + (vacances ? 'vacances' : p.type), text: vacances ? 'vacances' : p.type })),
    el('div', { class: 'personne-report' },
      el('span', { text: 'Report ' + deMois(ajouterMois(dep.mois, -1)) }),
      el('span', { class: 'chiffre', text: (p.report < 0 ? '− ' : '') + euros(Math.abs(p.report)) })),
    el('div', { class: 'personne-lignes' },
      lignes.length === 0 ? el('p', { class: 'aide personne-vide', text: 'Rien ce mois-ci.' }) : null,
      ...lignes.map((o) => lignePersonne(o, listes))),
    el('div', { class: 'personne-bas' },
      el('span', { class: 'aide chiffre', text: '+ ' + euros(p.plus) + '   − ' + euros(p.moins) }),
      el('span', { class: 'personne-etiquette', text: etiquette }),
      el('span', { class: 'personne-solde chiffre' + (alerte ? ' alerte' : ''), text: euros(Math.abs(p.solde_fin)) })));
}

// Nom du moyen de paiement d'une ligne
function moyenDe(o, listes) {
  if (estDonCarnet(o)) return 'don régulier';
  if (o.type === 'versement') return 'automatique';
  if (o.type === 'deja_paye') return 'déjà payé';
  if (o.carte_id) { const c = listes.cartes.find((x) => x.id === o.carte_id); return c ? c.nom : 'carte'; }
  if (o.compte_id) { const c = listes.comptes.find((x) => x.id === o.compte_id); return c ? c.nom : 'compte'; }
  return o.type === 'depart' ? 'départ' : '';
}

function libelleDe(o) {
  if (o.note) return o.note;
  if (o.type === 'retrait') return 'Retrait';
  if (o.type === 'virement') return 'Transfert';
  if (o.type === 'rentree') return 'Rentrée';
  if (o.type === 'fixe') return 'Fixe';
  if (o.type === 'depart') return 'Montant de départ';
  if (o.type === 'ajustement') return 'Ajustement';
  return o.montant > 0 ? 'Rentrée' : 'Dépense';
}

function lignePersonne(o, listes) {
  return el('button', {
    type: 'button', class: 'dep-ligne',
    onclick: () => {
      if (o.type === 'depense' || o.type === 'versement' || estDonCarnet(o)) feuilleDepense(o);
      else afficherMessage('Cette ligne se corrige dans l\'onglet Avoirs.');
    }
  },
    el('span', { class: 'dep-ligne-haut' },
      el('span', { class: 'dep-libelle', text: libelleDe(o) }),
      el('span', { class: 'chiffre dep-montant' + (o.montant > 0 ? ' plus' : ''), text: eurosSigne(o.montant) })),
    el('span', { class: 'aide dep-detail', text: jourCourt(o.date) + ' · ' + moyenDe(o, listes) }));
}

// ---------- Vue Maison : catégories à gauche, tickets à droite ----------

async function dessinerMaison(c, entete, suivant) {
  const precedent = ajouterMois(dep.mois, -1);
  const [tickets, avant, listes] = await Promise.all([
    demander(client.from('operations')
      .select(COLONNES_OP)
      .not('categorie_id', 'is', null).eq('statut', 'confirme')
      .gte('date', dep.mois).lt('date', suivant).order('date').order('id')),
    demander(client.from('operations').select('montant')
      .not('categorie_id', 'is', null).eq('statut', 'confirme')
      .gte('date', precedent).lt('date', dep.mois)),
    listesDepenses()
  ]);
  if (tickets === null || avant === null || listes === null) return;

  // Total par catégorie (une dépense compte en +, un remboursement en −)
  const categories = listes.categories
    .filter((cat) => cat.actif || tickets.some((t) => t.categorie_id === cat.id))
    .map((cat) => {
      const siens = tickets.filter((t) => t.categorie_id === cat.id);
      return { ...cat, tickets: siens, total: siens.reduce((s, t) => s - t.montant, 0) };
    });
  if (categories.length === 0) {
    remplir(c, entete, el('p', { class: 'vide', text: 'Aucune catégorie.' }));
    return;
  }
  if (!dep.categorie) dep.categorie = Number(lireMemoire('depenses_categorie')) || null;
  const choisie = categories.find((cat) => cat.id === dep.categorie) || categories[0];
  const plusGros = Math.max(1, ...categories.map((cat) => cat.total));
  const total = categories.reduce((s, cat) => s + cat.total, 0);
  const totalAvant = avant.reduce((s, t) => s - t.montant, 0);

  const liste = el('section', { class: 'carte maison-liste' },
    el('div', { class: 'maison-haut' },
      el('div', { class: 'aide', text: 'Maison · ' + nomDuMois(Number(dep.mois.slice(5, 7))) }),
      el('div', { class: 'maison-total' },
        el('span', { class: 'chiffre maison-somme', text: euros(total) }),
        moisPermisDep(precedent) ? el('span', { class: 'aide', text: nomDuMois(Number(precedent.slice(5, 7))) + ' : ' + euros(totalAvant) }) : null)),
    el('div', { class: 'maison-categories' },
      ...categories.map((cat) => el('button', {
        type: 'button', class: 'categorie', 'aria-pressed': String(cat.id === choisie.id),
        onclick: () => { dep.categorie = cat.id; ecrireMemoire('depenses_categorie', String(cat.id)); dessinerDepenses(); }
      },
        el('span', { class: 'categorie-nom', text: cat.nom }),
        el('span', { class: 'barre' }, el('span', { style: 'width:' + Math.round(Math.max(0, cat.total) / plusGros * 100) + '%' })),
        el('span', { class: 'chiffre categorie-total' + (cat.tickets.length ? '' : ' vide-total'), text: cat.tickets.length ? euros(cat.total) : '—' })))));

  const nb = choisie.tickets.length;
  const detail = el('section', { class: 'carte maison-detail' },
    el('div', { class: 'detail-haut' },
      el('div', {},
        el('div', { class: 'aide', text: nb + (nb > 1 ? ' tickets' : ' ticket') }),
        el('h2', {}, choisie.nom + ' · ', el('span', { class: 'chiffre', text: euros(choisie.total) }))),
      el('button', { type: 'button', class: 'bouton-principal', onclick: () => feuilleDepense(null, { categorie: choisie.id }) }, '+ Ticket')),
    nb === 0 ? el('p', { class: 'vide', text: 'Rien dans cette catégorie ce mois-ci.' }) : el('div', { class: 'ticket ticket-titres' },
      el('span', { text: 'Date' }), el('span', { text: 'Note' }), el('span', { class: 'ticket-moyen', text: 'Payé avec' }), el('span', { class: 'a-droite', text: 'Montant' })),
    ...choisie.tickets.map((t) => el('button', { type: 'button', class: 'ticket', onclick: () => feuilleDepense(t) },
      el('span', { class: 'aide chiffre', text: jourCourt(t.date) }),
      el('span', { class: 'ticket-note', text: libelleDe(t) }),
      el('span', { class: 'ticket-moyen', text: moyenDe(t, listes) }),
      el('span', { class: 'chiffre a-droite ticket-montant' + (t.montant > 0 ? ' plus' : ''),
        text: t.montant > 0 ? '+ ' + euros(t.montant) : euros(-t.montant) }))),
    el('p', { class: 'aide detail-bas', text: 'Toucher un ticket pour le modifier ou le supprimer.' }));

  remplir(c, entete, el('div', { class: 'maison' }, liste, detail));
}

// ---------- Fenêtre « + Dépense » / modifier ----------

// Relevé Visa calculé d'après la date (comme la base) : jusqu'au jour de fin inclus → ce mois, sinon le suivant
function releveCalcule(carte, date) {
  return Number(date.slice(8, 10)) <= carte.jour_fin ? moisDe(date) : ajouterMois(moisDe(date), 1);
}

// Parts égales en centimes ; le centime restant va à la dernière personne
function parts(total, n) {
  const part = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? total - part * (n - 1) : part));
}

// op : la ligne à modifier (null pour une nouvelle). choix : { categorie } pour « + Ticket ».
// Ligne d'un don régulier à la charge d'un carnet (deux lignes liées, sans compte, script 19)
function estDonCarnet(o) {
  return !!(o.groupe && o.auto_cle && o.auto_cle.startsWith('don:'));
}

async function feuilleDepense(op, choix = {}) {
  const listes = await listesDepenses();
  if (!listes) return;
  if (op && estDonCarnet(op)) { feuilleDonCarnet(op, listes); return; }
  const versement = op && op.type === 'versement';

  // État du formulaire
  const f = {
    sens: op ? (op.montant >= 0 ? 1 : -1) : -1,
    moyen: op ? (op.carte_id ? 'carte:' + op.carte_id : op.compte_id ? 'compte:' + op.compte_id : null) : lireMemoire('depenses_moyen'),
    pour: new Set(op ? (op.voyage_id ? [] : [op.personne_id ? 'p:' + op.personne_id : 'c:' + op.categorie_id])
                     : choix.categorie ? ['c:' + choix.categorie] : []),
    voyage: !!((op && op.voyage_id) || choix.voyage), // la dépense est pour un voyage (puce « Voyage… »)
    maison: !!((op && op.categorie_id) || choix.categorie),
    repartir: false,
    fixe: false,          // la dépense est un paiement d'une charge fixe (puce « Fixe… »)
    saisis: new Map(),    // « Répartir » : montants tapés à la main, par personne ou catégorie
    releve: op ? op.releve : null
  };
  // Le moyen gardé en mémoire doit encore exister
  const moyenExiste = (m) => m && (m.startsWith('carte:')
    ? listes.cartes.some((c) => 'carte:' + c.id === m)
    : listes.comptes.some((c) => 'compte:' + c.id === m && c.actif));
  if (!op && !moyenExiste(f.moyen)) {
    const premier = listes.comptes.find((c) => c.type === 'banque' && c.actif);
    f.moyen = premier ? 'compte:' + premier.id : null;
  }

  const champMontant = el('input', { id: 'dep-montant', class: 'montant-grand', inputmode: 'decimal', autocomplete: 'off',
    'aria-label': 'Montant', value: op ? montantPourChamp(Math.abs(op.montant)) : '' });
  const champDate = el('input', { id: 'dep-date', type: 'date', value: op ? op.date : aujourdhui() });
  const champNote = el('input', { id: 'dep-note', autocomplete: 'off', maxlength: '200', value: op && op.note ? op.note : '' });
  const champMutuelle = el('input', { id: 'dep-mutuelle', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00' });
  const champFixe = el('select', { id: 'dep-fixe' });
  // Voyage : le voyage, sa catégorie, et « déjà payé » (ne touche aucun compte)
  const champVoyage = el('select', { id: 'dep-voyage' },
    ...listes.voyages.map((x) => el('option', { value: String(x.id), text: x.nom })));
  champVoyage.value = String(op && op.voyage_id ? op.voyage_id : choix.voyage || (listes.voyages[0] || {}).id || '');
  const champCatVoyage = el('select', { id: 'dep-voyage-cat' },
    ...listes.voyageCategories.map((x) => el('option', { value: String(x.id), text: x.nom })));
  if (op && op.voyage_categorie_id) champCatVoyage.value = String(op.voyage_categorie_id);
  else if (choix.voyageCategorie) champCatVoyage.value = String(choix.voyageCategorie);
  const caseDeja = el('input', { type: 'checkbox', id: 'dep-deja', checked: !!(op && op.type === 'deja_paye') });
  caseDeja.addEventListener('change', () => majDeja());
  // « + Rentrée » : don régulier (ex. 15 € par mois), versé tout seul le 1er de chaque mois
  const caseRegulier = el('input', { type: 'checkbox', id: 'dep-regulier' });
  // D'où vient l'argent : reçu sur un compte, ou à la charge d'un carnet de dettes (sa dette augmente, aucun argent reçu)
  const carnets = listes.personnes.filter((p) => p.type === 'dette' && (p.fin === null || p.fin >= moisDe(aujourdhui())));
  const champCarnet = el('select', { id: 'dep-carnet' },
    el('option', { value: '', text: 'Argent reçu, sur le compte choisi' }),
    ...carnets.map((p) => el('option', { value: String(p.id), text: 'À la charge de ' + p.nom + ' (sa dette augmente)' })));
  const zoneCarnet = el('div', { class: 'formulaire' }, ...champ('dep-carnet', 'D\'où vient l\'argent', champCarnet));
  const zoneRegulier = el('div', { class: 'formulaire' },
    el('label', { class: 'case-a-cocher' }, caseRegulier, 'Tous les mois (versé tout seul le 1er)'),
    zoneCarnet,
    el('p', { class: 'aide', text: 'Ex. 15 € par mois d\'une personne pour une autre, ajouté tout seul le 1er de chaque mois dans l\'enveloppe. '
      + 'Argent reçu : il arrive aussi sur le compte, le carnet du donneur ne bouge pas. '
      + 'À la charge d\'un carnet : aucun argent n\'arrive, ce carnet doit autant de plus chaque mois.' }));
  caseRegulier.addEventListener('change', () => majDeja());
  champCarnet.addEventListener('change', () => majDeja());
  const zoneMutuelle = el('div', { class: 'formulaire', id: 'zone-mutuelle' },
    ...champ('dep-mutuelle', 'À récupérer de la mutuelle (facultatif, €)', champMutuelle),
    el('p', { class: 'aide', text: 'Ajouté aux remboursements attendus (Avoirs → On me doit), à cocher « Reçu » quand il arrive.' }));
  const erreur = el('p', { class: 'erreur', role: 'alert' });

  const zoneSens = el('div');
  const zoneMoyen = el('div', { class: 'formulaire' });
  const carteMoyen = el('section', { class: 'carte' }, zoneMoyen); // cachée en entier quand il n'y a pas de moyen à choisir
  const zonePour = el('div', { class: 'formulaire' });

  const puce = (texte, actif, action, classe = '') =>
    el('button', { type: 'button', class: 'puce ' + classe, 'aria-pressed': String(actif), onclick: action }, texte);

  function dessinerSens() {
    remplir(zoneSens, el('div', { class: 'segments', role: 'group', 'aria-label': 'Sens' },
      el('button', { type: 'button', 'aria-pressed': String(f.sens < 0), onclick: () => { f.sens = -1; tout(); } }, '− Dépense'),
      el('button', { type: 'button', 'aria-pressed': String(f.sens > 0), onclick: () => { f.sens = 1; f.fixe = false; f.voyage = false; tout(); } }, '+ Rentrée')));
  }

  function dessinerMoyen() {
    const choisir = (m) => () => { f.moyen = m; f.releve = null; dessinerMoyen(); };
    const groupe = (titre, liste, prefixe, classe) => liste.length === 0 ? null : [
      el('span', { class: 'sous-titre', text: titre }),
      el('div', { class: 'puces' }, ...liste.map((x) => puce(x.nom, f.moyen === prefixe + x.id, choisir(prefixe + x.id), classe)))];
    const banques = listes.comptes.filter((c) => c.type === 'banque' && c.actif);
    const poches = listes.comptes.filter((c) => c.type !== 'banque' && c.actif);
    remplir(zoneMoyen,
      el('h3', { text: f.sens < 0 ? 'Payé avec' : 'Reçu sur' }),
      ...(groupe('Comptes', banques, 'compte:', '') || []),
      ...(groupe('Cartes', listes.cartes, 'carte:', '') || []),
      ...(groupe('Poches et bons', poches, 'compte:', 'poche') || []),
      noteCarte());
  }

  // Sous la carte choisie : son relevé (Visa) ou son débit différé (Visa Carrefour)
  function noteCarte() {
    if (!f.moyen || !f.moyen.startsWith('carte:') || !champDate.value) return null;
    const carte = listes.cartes.find((c) => 'carte:' + c.id === f.moyen);
    if (carte.mode === 'differe') {
      return el('p', { class: 'note-carte', text: 'Débitée toute seule environ ' + carte.delai_jours + ' jours après l\'achat.' });
    }
    const calcule = releveCalcule(carte, champDate.value);
    const releve = f.releve || calcule;
    const autre = releve === calcule ? ajouterMois(calcule, 1) : calcule;
    return el('div', { class: 'note-carte' },
      el('span', {},
        el('strong', { text: 'Relevé ' + carte.nom + ' ' + deMois(releve) }),
        ' · débité début ' + nomDuMois(Number(ajouterMois(releve, 1).slice(5, 7))) + (releve !== calcule ? ' (changé à la main)' : '')),
      el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => { f.releve = autre === calcule ? null : autre; dessinerMoyen(); } },
        releve === calcule ? 'Relevé suivant' : 'Remettre'));
  }

  // Nom d'une clé « p:12 » (personne) ou « c:3 » (catégorie)
  const nomDeCle = (k) => k.startsWith('p:')
    ? (listes.personnes.find((p) => 'p:' + p.id === k) || {}).nom
    : (listes.categories.find((c) => 'c:' + c.id === k) || {}).nom;

  function dessinerPour() {
    const date = champDate.value || aujourdhui();
    const mois = moisDe(date);
    const personnes = listes.personnes.filter((p) =>
      ((p.fin === null || mois <= p.fin) && (p.debut === null || mois >= moisDe(p.debut))) || f.pour.has('p:' + p.id));
    // En « Répartir », chaque puce s'ajoute ou s'enlève ; sinon elle remplace le choix
    const basculer = (cle) => () => {
      if (f.repartir) {
        if (f.pour.has(cle)) { f.pour.delete(cle); f.saisis.delete(cle); } else f.pour.add(cle);
      } else {
        f.pour = new Set([cle]);
        if (cle.startsWith('p:')) f.maison = false;
      }
      f.fixe = false;
      f.voyage = false;
      dessinerPour();
    };
    const categories = listes.categories.filter((c) => c.actif || f.pour.has('c:' + c.id));
    const nouvelle = !op;
    const charges = listes.charges.filter((c) => c.fin === null || c.fin > mois);
    remplir(zonePour,
      el('div', { class: 'pour-haut' },
        el('h3', { text: 'Pour' }),
        nouvelle && !f.fixe && !f.voyage ? el('label', { class: 'case-a-cocher' },
          el('input', { type: 'checkbox', checked: f.repartir, onchange: (e) => {
            f.repartir = e.target.checked;
            f.saisis.clear();
            if (!f.repartir && f.pour.size > 1) f.pour = new Set([[...f.pour][0]]);
            dessinerPour();
          } }), 'Répartir entre plusieurs') : null),
      el('div', { class: 'puces' },
        ...personnes.map((p) => puce(p.nom, f.pour.has('p:' + p.id), basculer('p:' + p.id), 'fonce')),
        puce('Maison…', f.maison, () => {
          f.maison = f.repartir ? !f.maison : true;
          f.fixe = false;
          f.voyage = false;
          if (!f.repartir) f.pour = new Set([...f.pour].filter((k) => k.startsWith('c:')));
          dessinerPour();
        }, 'fonce'),
        nouvelle && f.sens < 0 && !f.repartir ? puce('Fixe…', f.fixe, () => {
          f.fixe = true; f.maison = false; f.voyage = false; f.pour = new Set(); dessinerPour();
        }, 'fonce') : null,
        f.sens < 0 && !f.repartir && (listes.voyages.length || f.voyage) ? puce('Voyage…', f.voyage, () => {
          f.voyage = true; f.maison = false; f.fixe = false; f.pour = new Set(); dessinerPour();
        }, 'fonce') : null),
      f.maison ? el('span', { class: 'sous-titre', text: f.repartir ? 'Catégories (plusieurs possibles)' : 'Catégorie' }) : null,
      f.maison ? el('div', { class: 'puces' }, ...categories.map((c) => puce(c.nom, f.pour.has('c:' + c.id), basculer('c:' + c.id)))) : null,
      f.fixe ? zoneFixe(charges) : null,
      f.voyage ? el('div', { class: 'formulaire' },
        ...champ('dep-voyage', 'Voyage', champVoyage), ...champ('dep-voyage-cat', 'Catégorie du voyage', champCatVoyage),
        !op || op.type === 'deja_paye' ? el('label', { class: 'case-a-cocher' }, caseDeja, 'Déjà payé (ne touche aucun compte)') : null,
        el('p', { class: 'aide', text: 'Déjà payé : payé avant l\'appli ou par quelqu\'un d\'autre. Une dépense déjà encodée dans l\'appli '
          + 'ne se retape pas : touche-la et choisis « Voyage… ».' })) : null,
      f.repartir ? zoneRepartition() : null);
    majDeja();
  }

  // « Déjà payé » : pas de moyen de paiement ni de mutuelle (la case ne vaut que pour un voyage)
  function majDeja() {
    if (!f.voyage) caseDeja.checked = false;
    zoneCarnet.hidden = !caseRegulier.checked;
    // pas de « Reçu sur » / « Payé avec » pour un déjà payé, ni pour un don à la charge d'un carnet
    carteMoyen.hidden = caseDeja.checked || (f.sens > 0 && caseRegulier.checked && champCarnet.value !== '');
    zoneMutuelle.hidden = caseDeja.checked || f.sens > 0;
  }

  // Puce « Fixe… » : la dépense devient un paiement de la charge choisie, pour le mois de la date
  function zoneFixe(charges) {
    const groupes = [];
    charges.forEach((c) => {
      let g = groupes.find((x) => x.nom === c.groupe);
      if (!g) { g = { nom: c.groupe, charges: [] }; groupes.push(g); }
      g.charges.push(c);
    });
    const valeur = champFixe.value;
    remplir(champFixe, el('option', { value: '', text: 'Choisis une charge…' }),
      ...groupes.map((g) => el('optgroup', { label: g.nom }, ...g.charges.map((c) => el('option', { value: String(c.id), text: c.nom })))));
    champFixe.value = valeur;
    return el('div', { class: 'formulaire' },
      ...champ('dep-fixe', 'Charge fixe', champFixe),
      el('p', { class: 'aide', text: 'Payé avec ce qui est choisi plus haut, et retiré de la réserve de la charge. '
        + 'La note dit de quoi il s\'agit (ex. « anniversaire »). Pour corriger : Fixes, en touchant la charge.' }));
  }

  // « Répartir » : un montant par ligne, préremplis à parts égales ; la dernière ligne prend le reste
  const resteRepartition = el('p', { class: 'resume-repartition', id: 'dep-reste' });
  function montantsRepartition() {
    const total = lireMontant(champMontant.value) || 0;
    const cles = [...f.pour];
    const egaux = cles.length ? parts(total, cles.length) : [];
    const montants = cles.map((k, i) => (i < cles.length - 1
      ? (f.saisis.has(k) ? lireMontant(f.saisis.get(k)) : egaux[i]) : null));
    const autres = montants.slice(0, -1);
    const dernier = autres.some((m) => m === null) ? null : total - autres.reduce((s, m) => s + m, 0);
    if (cles.length) montants[cles.length - 1] = dernier;
    return { cles, montants, total };
  }
  function majReste() {
    const { cles, montants } = montantsRepartition();
    const dernier = montants[cles.length - 1];
    resteRepartition.classList.toggle('erreur', dernier === null || dernier <= 0);
    resteRepartition.textContent = cles.length < 2 ? 'Choisis au moins deux personnes ou catégories.'
      : dernier === null ? 'Un montant est invalide.'
      : dernier <= 0 ? 'Les montants dépassent le total.'
      : nomDeCle(cles[cles.length - 1]) + ' : ' + euros(dernier) + ' (le reste)';
  }
  function zoneRepartition() {
    const { cles, montants } = montantsRepartition();
    const lignes = cles.slice(0, -1).map((k, i) => {
      const input = el('input', { inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', 'aria-label': 'Montant pour ' + nomDeCle(k),
        value: f.saisis.has(k) ? f.saisis.get(k) : (montants[i] ? montantPourChamp(montants[i]) : '') });
      input.addEventListener('input', () => { f.saisis.set(k, input.value); majReste(); });
      return el('div', { class: 'depart-ligne' }, el('span', { text: nomDeCle(k) }), input);
    });
    majReste();
    return el('div', { class: 'formulaire' }, ...lignes, resteRepartition);
  }

  function tout() { dessinerSens(); dessinerMoyen(); dessinerPour(); zoneRegulier.hidden = f.sens < 0; }
  champDate.addEventListener('change', () => { f.releve = null; dessinerMoyen(); dessinerPour(); });
  champMontant.addEventListener('input', () => { if (f.repartir) { f.saisis.clear(); dessinerPour(); } });
  if (!versement) tout();

  // Enregistrer
  // Après un nouveau don régulier : relancer les automatismes, la ligne du mois arrive tout de suite
  async function apresDon() {
    jourDesAutomatismes = null;
    await lancerAutomatismes();
    await dessinerDepenses();
  }

  async function enregistrer() {
    erreur.textContent = '';
    const total = lireMontant(champMontant.value);
    if (!total) { erreur.textContent = 'Montant invalide (ex. 13,99).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    const note = champNote.value.trim() || null;

    if (versement) {
      return ecrireDepense(client.from('operations').update({ date: champDate.value, montant: total, note }).eq('id', op.id),
        'Versement modifié');
    }
    // Voyage « déjà payé » : compte dans le voyage, ne touche aucun compte
    if (f.voyage && caseDeja.checked) {
      if (!champVoyage.value) { erreur.textContent = 'Crée d\'abord un voyage (Dépenses → Voyages).'; return; }
      const ligne = { type: 'deja_paye', date: champDate.value, note, montant: -total, compte_id: null, carte_id: null, releve: null,
        personne_id: null, categorie_id: null, voyage_id: Number(champVoyage.value), voyage_categorie_id: Number(champCatVoyage.value) };
      return ecrireDepense(op ? client.from('operations').update(ligne).eq('id', op.id) : client.from('operations').insert(ligne),
        op ? 'Modifié' : 'Ajouté au voyage (déjà payé)');
    }
    // Don régulier à la charge d'un carnet : aucun argent reçu, donc pas de compte
    if (!op && f.sens > 0 && caseRegulier.checked && champCarnet.value) {
      const [cle] = [...f.pour];
      if (f.repartir || !cle || !cle.startsWith('p:')) { erreur.textContent = 'Un don régulier va à une seule personne.'; return; }
      if (cle === 'p:' + champCarnet.value) { erreur.textContent = 'Choisis une autre personne que le carnet.'; return; }
      const carnet = carnets.find((p) => String(p.id) === champCarnet.value);
      if (!await ecrireDepense(client.from('dons_reguliers').insert({ personne_id: Number(cle.slice(2)), carnet_id: carnet.id,
        montant: total, note: note || 'De ' + carnet.nom, a_partir_de: moisDe(champDate.value) }),
        'Tous les mois : ' + euros(total) + ' de plus dû par ' + carnet.nom)) return;
      await apresDon();
      return;
    }
    if (!f.moyen) { erreur.textContent = 'Choisis avec quoi c\'est payé.'; return; }
    // Part que la mutuelle doit rendre (facultatif) : devient un remboursement attendu
    const mutuelle = champMutuelle.value.trim() ? lireMontant(champMutuelle.value) : 0;
    if (mutuelle === null || mutuelle > total) { erreur.textContent = 'À récupérer : montant invalide (pas plus que la dépense).'; return; }
    const [sorte, idMoyen] = f.moyen.split(':');

    if (f.fixe) {
      const charge = listes.charges.find((c) => String(c.id) === champFixe.value);
      if (!charge) { erreur.textContent = 'Choisis la charge fixe.'; return; }
      if (!await ecrireDepense(client.rpc('payer_partie', { p_charge_id: charge.id, p_mois: moisDe(champDate.value), p_montant: total,
        p_date: champDate.value, p_compte_id: sorte === 'compte' ? Number(idMoyen) : null, p_carte_id: sorte === 'carte' ? Number(idMoyen) : null,
        p_note: note }), charge.nom + ' : ' + euros(total) + ' payés (réserve de la charge)')) return;
      ecrireMemoire('depenses_moyen', f.moyen);
      await remboursementAttendu(mutuelle, note || charge.nom, champDate.value);
      return;
    }
    if (f.voyage && !champVoyage.value) { erreur.textContent = 'Crée d\'abord un voyage (Dépenses → Voyages).'; return; }
    if (!f.voyage && f.pour.size === 0) { erreur.textContent = f.maison ? 'Choisis une catégorie.' : 'Choisis pour qui.'; return; }
    if (f.repartir && f.pour.size < 2) { erreur.textContent = 'Pour répartir, choisis au moins deux personnes ou catégories.'; return; }

    // Don régulier : enregistré une fois, puis versé tout seul chaque mois (le mois de la date compris)
    if (!op && f.sens > 0 && caseRegulier.checked) {
      const [cle] = [...f.pour];
      if (f.repartir || !cle.startsWith('p:') || sorte !== 'compte') {
        erreur.textContent = 'Un don régulier va à une seule personne, sur un compte (pas une carte).'; return;
      }
      if (!await ecrireDepense(client.from('dons_reguliers').insert({ personne_id: Number(cle.slice(2)), compte_id: Number(idMoyen),
        montant: total, note: note || 'Don régulier', a_partir_de: moisDe(champDate.value) }),
        'Don régulier : ' + euros(total) + ' le 1er de chaque mois')) return;
      await apresDon();
      return;
    }
    const commun = {
      date: champDate.value, note,
      compte_id: sorte === 'compte' ? Number(idMoyen) : null,
      carte_id: sorte === 'carte' ? Number(idMoyen) : null,
      releve: sorte === 'carte' ? f.releve : null // null = la base le calcule d'après la date
    };
    // Pour qui / pour quoi : une personne, une catégorie Maison ou un voyage (les autres restent vides)
    const pour = (cle) => f.voyage
      ? { personne_id: null, categorie_id: null, voyage_id: Number(champVoyage.value), voyage_categorie_id: Number(champCatVoyage.value) }
      : { personne_id: cle.startsWith('p:') ? Number(cle.slice(2)) : null,
          categorie_id: cle.startsWith('c:') ? Number(cle.slice(2)) : null, voyage_id: null, voyage_categorie_id: null };

    if (op) {
      const [cle] = f.voyage ? [''] : [...f.pour];
      return ecrireDepense(client.from('operations').update({ ...commun, ...pour(cle), type: 'depense', montant: f.sens * total }).eq('id', op.id),
        f.voyage && !op.voyage_id ? 'Mis dans le voyage' : 'Modifié');
    }
    // Nouvelle ligne (ou une par personne ou catégorie) : un seul envoi, donc tout ou rien
    let lignes;
    if (f.repartir) {
      const { cles, montants } = montantsRepartition();
      if (montants.some((m) => m === null || m <= 0)) { erreur.textContent = 'Répartition : chaque montant doit être positif, et leur somme égale au total.'; return; }
      lignes = cles.map((k, i) => ({ ...commun, ...pour(k), type: 'depense', montant: f.sens * montants[i] }));
    } else {
      lignes = [{ ...commun, ...pour(f.voyage ? '' : [...f.pour][0]), type: 'depense', montant: f.sens * total }];
    }
    if (await ecrireDepense(client.from('operations').insert(lignes),
      lignes.length > 1 ? lignes.length + ' lignes enregistrées' : (f.sens < 0 ? 'Dépense enregistrée' : 'Rentrée enregistrée'))) {
      ecrireMemoire('depenses_moyen', f.moyen);
      const quoi = f.voyage ? (listes.voyages.find((x) => String(x.id) === champVoyage.value) || {}).nom : [...f.pour].map(nomDeCle).join(', ');
      if (f.sens < 0) await remboursementAttendu(mutuelle, note || quoi, champDate.value);
    }
  }

  // Ligne versée par un don régulier : on peut arrêter le don (plus rien à partir du mois prochain)
  const idDon = op && op.auto_cle && op.auto_cle.startsWith('don:') ? Number(op.auto_cle.split(':')[1]) : null;
  const arreterDon = idDon ? el('section', { class: 'carte formulaire' },
    el('p', { class: 'aide', text: 'Don régulier, versé tout seul le 1er du mois. Supprimée, cette ligne ne revient pas.' }),
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => ecrireDepense(
      client.from('dons_reguliers').update({ fin: moisDe(aujourdhui()) }).eq('id', idDon),
      'Don régulier arrêté : plus rien à partir du mois prochain') }, 'Arrêter ce don régulier')) : null;

  // Supprimer en deux touchers
  const supprimer = op ? el('button', { type: 'button', class: 'bouton-danger' }, 'Supprimer') : null;
  let confirme = false;
  if (supprimer) supprimer.addEventListener('click', () => {
    if (!confirme) { confirme = true; supprimer.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireDepense(client.from('operations').delete().eq('id', op.id), 'Ligne supprimée');
  });

  const formulaire = el('form', { class: 'formulaire dep-formulaire' },
    el('section', { class: 'carte dep-montant-zone' },
      versement ? el('p', { class: 'aide', text: op.auto_cle
        ? 'Argent de poche versé tout seul le 1er du mois. Supprimé, il ne revient pas.'
        : 'Budget de l\'enveloppe.' }) : zoneSens,
      el('div', { class: 'dep-montant-ligne' }, champMontant, el('span', { class: 'euro', text: '€' })),
      ...champ('dep-date', 'Date', champDate)),
    versement ? null : carteMoyen,
    versement ? null : el('section', { class: 'carte' }, zonePour),
    arreterDon,
    el('section', { class: 'carte formulaire' }, ...champ('dep-note', 'Note (facultatif)', champNote),
      !op && !versement ? zoneMutuelle : null,
      !op && !versement ? zoneRegulier : null),
    erreur,
    el('div', { class: 'boutons' }, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'), supprimer));
  formulaire.addEventListener('submit', (e) => { e.preventDefault(); enregistrer(); });
  ouvrirFeuille(op ? (versement ? (op.auto_cle ? 'Argent de poche' : 'Budget') : 'Modifier') : 'Nouvelle dépense', formulaire);
}

// Après une dépense : ce que la mutuelle doit rendre devient un remboursement attendu (Avoirs → On me doit)
async function remboursementAttendu(montant, quoi, date) {
  if (!montant) return;
  const libelle = ('Mutuelle · ' + (quoi || 'soins')).slice(0, 60);
  if (await reussir(client.from('remboursements').insert({ libelle, montant, date }))) {
    afficherMessage(euros(montant) + ' à récupérer de la mutuelle');
  } else {
    afficherMessage('La dépense est enregistrée, mais pas le remboursement attendu : ajoute-le dans Avoirs → On me doit.', true);
  }
}

// Écrit dans la base ; si tout va bien : ferme la feuille, message, redessine
// Don régulier à la charge d'un carnet : les deux lignes vont ensemble, on ne les modifie pas une par une
async function feuilleDonCarnet(op, listes) {
  const idDon = Number(op.auto_cle.split(':')[1]);
  const lignes = await demander(client.from('operations').select('id, montant, personne_id').eq('groupe', op.groupe));
  if (lignes === null) return;
  const nom = (id) => (listes.personnes.find((p) => p.id === id) || {}).nom || '?';
  const plus = lignes.find((l) => l.montant > 0), moins = lignes.find((l) => l.montant < 0);
  const texte = plus && moins
    ? nom(plus.personne_id) + ' : + ' + euros(plus.montant) + '. ' + nom(moins.personne_id) + ' doit ' + euros(-moins.montant) + ' de plus.'
    : 'Ligne seule (l\'autre a été supprimée).';
  let confirme = false;
  const supprimer = el('button', { type: 'button', class: 'bouton-danger', onclick: (e) => {
    if (!confirme) { confirme = true; e.target.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireDepense(client.from('operations').delete().eq('groupe', op.groupe), 'Mois supprimé (les deux lignes)');
  } }, 'Supprimer ce mois (les deux lignes)');
  ouvrirFeuille('Don régulier · ' + nomMois(moisDe(op.date)),
    el('section', { class: 'carte formulaire' },
      el('h3', { text: op.note || 'Don régulier' }),
      el('p', { text: texte }),
      el('p', { class: 'aide', text: 'Ajouté tout seul le 1er de chaque mois, sans argent reçu. Supprimé, ce mois ne revient pas. '
        + 'Pour changer le montant : arrêter ce don, puis en créer un nouveau.' }),
      el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => ecrireDepense(
        client.from('dons_reguliers').update({ fin: moisDe(aujourdhui()) }).eq('id', idDon),
        'Don régulier arrêté : plus rien à partir du mois prochain') }, 'Arrêter ce don régulier')),
    supprimer);
}

async function ecrireDepense(requete, message) {
  if (dep.occupe) return false; // évite le double toucher
  dep.occupe = true;
  try {
    if (!await reussir(requete)) return false; // erreur affichée, la feuille reste ouverte
    fermerFeuille();
    afficherMessage(message);
    dep.listes = null; // une enveloppe a pu être ajoutée ou modifiée
    await dessinerDepenses();
    return true;
  } finally {
    dep.occupe = false;
  }
}

// ---------- Enveloppe Vacances ----------

// Les mois proposés : à partir de "debut", 24 mois
function optionsMoisVacances(debut) {
  return Array.from({ length: 24 }, (_, i) => { const m = ajouterMois(debut, i); return [m, nomMois(m)]; });
}

// per : l'enveloppe à modifier (null pour une nouvelle)
async function feuilleVacances(per) {
  const premier = per ? moisDe(per.debut) : dep.mois;
  const debutListe = premier < moisDe(aujourdhui()) ? premier : moisDe(aujourdhui());
  const champNom = el('input', { id: 'vac-nom', autocomplete: 'off', maxlength: '40',
    value: per ? per.nom : 'Vacances ' + dep.mois.slice(0, 4) });
  const debut = menu('vac-debut', optionsMoisVacances(debutListe), premier);
  const fin = menu('vac-fin', optionsMoisVacances(debutListe), per ? per.fin : premier);
  const champBudget = el('input', { id: 'vac-budget', inputmode: 'decimal', autocomplete: 'off', placeholder: 'facultatif' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });

  // Lignes de l'enveloppe (pour savoir si on peut la supprimer, et ce qu'il reste)
  let lignes = [];
  if (per) {
    lignes = await demander(client.from('operations').select('id, montant').eq('personne_id', per.id));
    if (lignes === null) return;
  }
  const reste = lignes.reduce((s, o) => s + o.montant, 0);

  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Une enveloppe qui n\'existe que pendant les mois choisis. Ensuite, elle disparaît de l\'écran, mais son historique est gardé.' }),
    ...champ('vac-nom', 'Nom', champNom),
    ...champ('vac-debut', 'Premier mois', debut),
    ...champ('vac-fin', 'Dernier mois', fin),
    per ? null : el('div', { class: 'formulaire' }, ...champ('vac-budget', 'Budget (€), versé le premier mois', champBudget)),
    erreur,
    el('button', { type: 'submit', class: 'bouton-principal' }, per ? 'Enregistrer' : 'Créer l\'enveloppe'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = champNom.value.trim();
    if (nom.length < 1 || nom.length > 40) { erreur.textContent = 'Nom obligatoire (40 caractères maximum).'; return; }
    if (fin.value < debut.value) { erreur.textContent = 'Le dernier mois est avant le premier.'; return; }
    if (per) {
      ecrireDepense(client.from('personnes')
        .update({ nom, debut: debut.value, fin: fin.value }).eq('id', per.id), nom + ' : enregistré');
      return;
    }
    const budget = champBudget.value.trim() === '' ? 0 : lireMontant(champBudget.value);
    if (budget === null) { erreur.textContent = 'Budget invalide (ex. 1500 ou 1500,50).'; return; }
    ecrireDepense(client.rpc('creer_enveloppe', { p_nom: nom, p_debut: debut.value, p_fin: fin.value, p_budget: budget }),
      nom + ' : enveloppe créée');
  });

  // Ce qu'il reste : le remettre dans l'argent libre (une ligne d'ajustement)
  const cloture = per && reste !== 0 ? el('section', { class: 'carte formulaire' },
    el('h3', { text: reste > 0 ? 'Il reste ' + euros(reste) : 'Dépassé de ' + euros(-reste) }),
    el('p', { class: 'aide', text: 'Tant qu\'il n\'est pas remis à zéro, ce montant compte dans l\'argent déjà promis (onglet Avoirs).' }),
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () =>
      ecrireDepense(client.from('operations').insert({ date: aujourdhui(), montant: -reste, type: 'ajustement', personne_id: per.id, note: 'Clôture de l\'enveloppe' }),
        per.nom + ' : remise à zéro') },
      reste > 0 ? 'Remettre le reste dans l\'argent libre' : 'Remettre à zéro')) : null;

  // Supprimer : seulement si l'enveloppe n'a aucune ligne
  let confirme = false;
  const supprimer = per && lignes.length === 0 ? el('button', { type: 'button', class: 'bouton-danger', onclick: (e) => {
    if (!confirme) { confirme = true; e.target.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireDepense(client.from('personnes').delete().eq('id', per.id), per.nom + ' : supprimée');
  } }, 'Supprimer l\'enveloppe') : null;
  const aideSupprimer = per && lignes.length > 0
    ? el('p', { class: 'aide', text: 'Pour la supprimer, supprime d\'abord ses lignes.' }) : null;

  ouvrirFeuille(per ? per.nom : 'Enveloppe vacances', formulaire, cloture, supprimer, aideSupprimer);
}
