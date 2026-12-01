// Onglet Dépenses : vues Personnes et Maison, fenêtre « + Dépense », enveloppe Vacances.
// La vue Poches est dans poches.js.

const dep = {
  vue: 'personnes',     // 'personnes', 'maison' ou 'poches'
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
const COLONNES_OP = 'id, date, montant, type, statut, compte_id, carte_id, releve, personne_id, categorie_id, note, groupe, auto_cle';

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
  const [comptes, cartes, personnes, categories] = await Promise.all([
    demander(client.from('comptes').select('id, nom, type, actif, ordre').order('ordre').order('id')),
    demander(client.from('cartes').select('id, nom, mode, jour_fin, delai_jours').order('id')),
    demander(client.from('personnes').select('id, nom, type, debut, fin').order('ordre').order('id')),
    demander(client.from('categories').select('id, nom, actif').order('ordre').order('id'))
  ]);
  if (!comptes || !cartes || !personnes || !categories) return null;
  dep.listes = { comptes, cartes, personnes, categories };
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
    ...[['personnes', 'Personnes'], ['maison', 'Maison'], ['poches', 'Poches']].map(([v, t]) =>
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
  const vacances = dep.vue === 'personnes'
    ? el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleVacances(null) }, '+ Vacances') : null;
  const entete = enTete('Dépenses', [choix, selecteur], [vacances, ajouter].filter(Boolean));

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
  if (o.type === 'versement') return 'automatique';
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
      if (o.type === 'depense' || o.type === 'versement') feuilleDepense(o);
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
async function feuilleDepense(op, choix = {}) {
  const listes = await listesDepenses();
  if (!listes) return;
  const versement = op && op.type === 'versement';

  // État du formulaire
  const f = {
    sens: op ? (op.montant >= 0 ? 1 : -1) : -1,
    moyen: op ? (op.carte_id ? 'carte:' + op.carte_id : op.compte_id ? 'compte:' + op.compte_id : null) : lireMemoire('depenses_moyen'),
    pour: new Set(op ? [op.personne_id ? 'p:' + op.personne_id : 'c:' + op.categorie_id]
                     : choix.categorie ? ['c:' + choix.categorie] : []),
    maison: !!((op && op.categorie_id) || choix.categorie),
    repartir: false,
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
  const erreur = el('p', { class: 'erreur', role: 'alert' });

  const zoneSens = el('div');
  const zoneMoyen = el('div', { class: 'formulaire' });
  const zonePour = el('div', { class: 'formulaire' });

  const puce = (texte, actif, action, classe = '') =>
    el('button', { type: 'button', class: 'puce ' + classe, 'aria-pressed': String(actif), onclick: action }, texte);

  function dessinerSens() {
    remplir(zoneSens, el('div', { class: 'segments', role: 'group', 'aria-label': 'Sens' },
      el('button', { type: 'button', 'aria-pressed': String(f.sens < 0), onclick: () => { f.sens = -1; tout(); } }, '− Dépense'),
      el('button', { type: 'button', 'aria-pressed': String(f.sens > 0), onclick: () => { f.sens = 1; tout(); } }, '+ Rentrée')));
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

  function dessinerPour() {
    const date = champDate.value || aujourdhui();
    const mois = moisDe(date);
    const personnes = listes.personnes.filter((p) =>
      ((p.fin === null || mois <= p.fin) && (p.debut === null || mois >= moisDe(p.debut))) || f.pour.has('p:' + p.id));
    const choisirPersonne = (id) => () => {
      const cle = 'p:' + id;
      if (f.repartir) {
        if (f.pour.has(cle)) f.pour.delete(cle); else f.pour.add(cle);
      } else {
        f.pour = new Set([cle]);
      }
      f.maison = false;
      dessinerPour();
    };
    const categories = listes.categories.filter((c) => c.actif || f.pour.has('c:' + c.id));
    const nouvelle = !op;
    const choisies = personnes.filter((p) => f.pour.has('p:' + p.id));
    const total = lireMontant(champMontant.value);
    remplir(zonePour,
      el('div', { class: 'pour-haut' },
        el('h3', { text: 'Pour' }),
        nouvelle ? el('label', { class: 'case-a-cocher' },
          el('input', { type: 'checkbox', checked: f.repartir, onchange: (e) => {
            f.repartir = e.target.checked;
            if (f.repartir) { f.maison = false; f.pour = new Set([...f.pour].filter((k) => k.startsWith('p:'))); }
            else if (f.pour.size > 1) f.pour = new Set([[...f.pour][0]]);
            dessinerPour();
          } }), 'Répartir entre plusieurs') : null),
      el('div', { class: 'puces' },
        ...personnes.map((p) => puce(p.nom, f.pour.has('p:' + p.id), choisirPersonne(p.id), 'fonce')),
        puce('Maison…', f.maison, () => { f.maison = true; f.repartir = false; f.pour = new Set([...f.pour].filter((k) => k.startsWith('c:'))); dessinerPour(); }, 'fonce')),
      f.maison ? el('span', { class: 'sous-titre', text: 'Catégorie' }) : null,
      f.maison ? el('div', { class: 'puces' }, ...categories.map((c) =>
        puce(c.nom, f.pour.has('c:' + c.id), () => { f.pour = new Set(['c:' + c.id]); dessinerPour(); }))) : null,
      f.repartir && choisies.length >= 2 && total ? resumeRepartition(total, choisies) : null);
  }

  function resumeRepartition(total, choisies) {
    const montants = parts(total, choisies.length);
    const egal = montants.every((m) => m === montants[0]);
    return el('div', { class: 'resume-repartition' },
      el('strong', { text: euros(total) + ' ÷ ' + choisies.length + ' = ' + euros(montants[0]) + ' chacun' }),
      ' · ' + choisies.length + ' lignes seront créées : ' + choisies.map((p) => p.nom).join(', ') + '.',
      egal ? null : el('span', { class: 'aide bloc', text: 'Ça ne tombe pas juste : ' + choisies[choisies.length - 1].nom + ' a ' + euros(montants[montants.length - 1]) + '.' }));
  }

  function tout() { dessinerSens(); dessinerMoyen(); dessinerPour(); }
  champDate.addEventListener('change', () => { f.releve = null; dessinerMoyen(); dessinerPour(); });
  champMontant.addEventListener('input', () => { if (f.repartir) dessinerPour(); });
  if (!versement) tout();

  // Enregistrer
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
    if (!f.moyen) { erreur.textContent = 'Choisis avec quoi c\'est payé.'; return; }
    if (f.pour.size === 0) { erreur.textContent = f.maison ? 'Choisis une catégorie.' : 'Choisis pour qui.'; return; }
    if (f.repartir && f.pour.size < 2) { erreur.textContent = 'Pour répartir, choisis au moins deux personnes.'; return; }

    const [sorte, idMoyen] = f.moyen.split(':');
    const commun = {
      date: champDate.value, note,
      compte_id: sorte === 'compte' ? Number(idMoyen) : null,
      carte_id: sorte === 'carte' ? Number(idMoyen) : null,
      releve: sorte === 'carte' ? f.releve : null // null = la base le calcule d'après la date
    };
    const pour = (cle) => ({
      personne_id: cle.startsWith('p:') ? Number(cle.slice(2)) : null,
      categorie_id: cle.startsWith('c:') ? Number(cle.slice(2)) : null
    });

    if (op) {
      const [cle] = [...f.pour];
      return ecrireDepense(client.from('operations').update({ ...commun, ...pour(cle), montant: f.sens * total }).eq('id', op.id),
        'Modifié');
    }
    // Nouvelle ligne (ou une par personne) : un seul envoi, donc tout ou rien
    const cles = listes.personnes.map((p) => 'p:' + p.id).filter((k) => f.pour.has(k));
    const lignes = f.repartir
      ? parts(total, cles.length).map((m, i) => ({ ...commun, ...pour(cles[i]), type: 'depense', montant: f.sens * m }))
      : [{ ...commun, ...pour([...f.pour][0]), type: 'depense', montant: f.sens * total }];
    if (await ecrireDepense(client.from('operations').insert(lignes),
      lignes.length > 1 ? lignes.length + ' lignes enregistrées' : (f.sens < 0 ? 'Dépense enregistrée' : 'Rentrée enregistrée'))) {
      ecrireMemoire('depenses_moyen', f.moyen);
    }
  }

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
    versement ? null : el('section', { class: 'carte' }, zoneMoyen),
    versement ? null : el('section', { class: 'carte' }, zonePour),
    el('section', { class: 'carte formulaire' }, ...champ('dep-note', 'Note (facultatif)', champNote)),
    erreur,
    el('div', { class: 'boutons' }, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'), supprimer));
  formulaire.addEventListener('submit', (e) => { e.preventDefault(); enregistrer(); });
  ouvrirFeuille(op ? (versement ? (op.auto_cle ? 'Argent de poche' : 'Budget') : 'Modifier') : 'Nouvelle dépense', formulaire);
}

// Écrit dans la base ; si tout va bien : ferme la feuille, message, redessine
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
