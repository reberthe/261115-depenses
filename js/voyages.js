// Onglet Dépenses, vue Voyages : un voyage = un nom et des dates, ses dépenses rangées par catégorie.
// Une dépense de voyage compte seulement ici (pas dans Maison ni dans une enveloppe).
// « Déjà payé » : ligne qui compte dans le voyage sans toucher aucun compte.

async function dessinerVoyages(c, choix, ajouter) {
  const listes = await listesDepenses();
  if (!listes) return;
  const entete = enTete('Dépenses', [choix], [ajouter]);

  if (listes.voyages.length === 0) {
    remplir(c, entete, el('section', { class: 'carte formulaire' },
      el('p', { class: 'vide', text: 'Aucun voyage pour l\'instant.' }),
      el('button', { type: 'button', class: 'bouton-principal', onclick: () => feuilleVoyage(null) }, 'Créer un voyage')));
    return;
  }
  if (!dep.voyage) dep.voyage = Number(lireMemoire('depenses_voyage')) || null;
  const voyage = listes.voyages.find((v) => v.id === dep.voyage) || listes.voyages[0];
  dep.voyage = voyage.id;

  const lignes = await demander(client.from('operations').select(COLONNES_OP)
    .eq('voyage_id', voyage.id).order('date').order('id'));
  if (lignes === null) return;

  // Total par catégorie (une dépense compte en +, un remboursement en −) ; « Tout » en premier
  const categories = listes.voyageCategories.map((cat) => {
    const siens = lignes.filter((o) => o.voyage_categorie_id === cat.id);
    return { ...cat, lignes: siens, total: siens.reduce((s, o) => s - o.montant, 0) };
  });
  const total = lignes.reduce((s, o) => s - o.montant, 0);
  const tout = { id: 0, nom: 'Tout le voyage', lignes, total };
  const choisie = categories.find((cat) => cat.id === dep.voyageCategorie) || tout;
  const plusGros = Math.max(1, ...categories.map((cat) => cat.total));

  // Choix du voyage (le plus récent d'abord)
  const choixVoyage = el('div', { class: 'voyages-choix', role: 'group', 'aria-label': 'Voyage affiché' },
    ...listes.voyages.map((v) => el('button', {
      type: 'button', class: 'puce', 'aria-pressed': String(v.id === voyage.id),
      onclick: () => { dep.voyage = v.id; dep.voyageCategorie = null; ecrireMemoire('depenses_voyage', String(v.id)); dessinerDepenses(); }
    }, v.nom)),
    el('button', { type: 'button', class: 'puce puce-ajout', onclick: () => feuilleVoyage(null) }, '+ Voyage'));

  const bouton = (cat) => el('button', {
    type: 'button', class: 'categorie', 'aria-pressed': String(cat.id === choisie.id),
    onclick: () => { dep.voyageCategorie = cat.id; dessinerDepenses(); }
  },
    el('span', { class: 'categorie-nom', text: cat.nom }),
    cat.id ? el('span', { class: 'barre' }, el('span', { style: 'width:' + Math.round(Math.max(0, cat.total) / plusGros * 100) + '%' }))
      : el('span'),
    el('span', { class: 'chiffre categorie-total' + (cat.lignes.length ? '' : ' vide-total'), text: cat.lignes.length ? euros(cat.total) : '—' }));

  const liste = el('section', { class: 'carte maison-liste' },
    el('div', { class: 'maison-haut' },
      el('div', { class: 'aide', text: voyage.nom + ' · ' + periodeVoyage(voyage) }),
      el('div', { class: 'maison-total' },
        el('span', { class: 'chiffre maison-somme', text: euros(total) }),
        el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleVoyage(voyage) }, 'Modifier le voyage'))),
    el('div', { class: 'maison-categories' }, bouton(tout), ...categories.map(bouton)),
    el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => feuilleCategorieVoyage(listes) }, '+ Catégorie'));

  const nb = choisie.lignes.length;
  const detail = el('section', { class: 'carte maison-detail' },
    el('div', { class: 'detail-haut' },
      el('div', {},
        el('div', { class: 'aide', text: nb + (nb > 1 ? ' dépenses' : ' dépense') }),
        el('h2', {}, choisie.nom + ' · ', el('span', { class: 'chiffre', text: euros(choisie.total) }))),
      el('button', { type: 'button', class: 'bouton-principal',
        onclick: () => feuilleDepense(null, { voyage: voyage.id, voyageCategorie: choisie.id || null }) }, '+ Dépense voyage')),
    nb === 0 ? el('p', { class: 'vide', text: 'Rien ici pour l\'instant.' }) : el('div', { class: 'ticket ticket-titres' },
      el('span', { text: 'Date' }), el('span', { text: 'Note' }), el('span', { class: 'ticket-moyen', text: 'Payé avec' }), el('span', { class: 'a-droite', text: 'Montant' })),
    ...choisie.lignes.map((o) => el('button', { type: 'button', class: 'ticket', onclick: () => feuilleDepense(o) },
      el('span', { class: 'aide chiffre', text: jourCourt(o.date) }),
      el('span', { class: 'ticket-note', text: (choisie.id ? '' : nomCategorieVoyage(o, listes) + ' · ') + libelleDe(o) }),
      el('span', { class: 'ticket-moyen', text: moyenDe(o, listes) }),
      el('span', { class: 'chiffre a-droite ticket-montant' + (o.montant > 0 ? ' plus' : ''),
        text: o.montant > 0 ? '+ ' + euros(o.montant) : euros(-o.montant) }))),
    el('p', { class: 'aide detail-bas', text: 'Toucher une dépense pour la modifier ou la supprimer. '
      + 'Une dépense déjà encodée ailleurs : touche-la (Personnes ou Maison) et choisis « Voyage… ».' }));

  remplir(c, entete, choixVoyage, el('div', { class: 'maison' }, liste, detail));
}

// "du 1/7 au 15/7/2027"
function periodeVoyage(v) {
  return v.debut === v.fin ? dateLongue(v.debut) : 'du ' + dateLongue(v.debut) + ' au ' + dateLongue(v.fin);
}

function nomCategorieVoyage(o, listes) {
  const cat = listes.voyageCategories.find((x) => x.id === o.voyage_categorie_id);
  return cat ? cat.nom : '?';
}

// Créer ou modifier un voyage (nom, dates) ; le supprimer s'il n'a aucune dépense
async function feuilleVoyage(v) {
  const champNom = el('input', { id: 'voy-nom', autocomplete: 'off', maxlength: '60', value: v ? v.nom : '' });
  const champDebut = el('input', { id: 'voy-debut', type: 'date', value: v ? v.debut : aujourdhui() });
  const champFin = el('input', { id: 'voy-fin', type: 'date', value: v ? v.fin : aujourdhui() });
  const erreur = el('p', { class: 'erreur', role: 'alert' });

  let nbLignes = 0;
  if (v) {
    const lignes = await demander(client.from('operations').select('id').eq('voyage_id', v.id).limit(1));
    if (lignes === null) return;
    nbLignes = lignes.length;
  }

  const formulaire = el('form', { class: 'formulaire' },
    ...champ('voy-nom', 'Nom (ex. Rome 2027)', champNom),
    ...champ('voy-debut', 'Premier jour', champDebut),
    ...champ('voy-fin', 'Dernier jour', champFin),
    erreur,
    el('button', { type: 'submit', class: 'bouton-principal' }, v ? 'Enregistrer' : 'Créer le voyage'));
  formulaire.addEventListener('submit', async (e) => {
    e.preventDefault();
    erreur.textContent = '';
    const nom = champNom.value.trim();
    if (nom.length < 1 || nom.length > 60) { erreur.textContent = 'Nom obligatoire (60 caractères maximum).'; return; }
    if (!champDebut.value || !champFin.value) { erreur.textContent = 'Choisis les deux dates.'; return; }
    if (champFin.value < champDebut.value) { erreur.textContent = 'Le dernier jour est avant le premier.'; return; }
    const donnees = { nom, debut: champDebut.value, fin: champFin.value };
    if (v) {
      await ecrireDepense(client.from('voyages').update(donnees).eq('id', v.id), nom + ' : enregistré');
      return;
    }
    const cree = await ecrireDepense(client.from('voyages').insert(donnees), nom + ' : voyage créé');
    if (cree) { // ouvrir le nouveau voyage
      const nouveau = (dep.listes = null, await listesDepenses());
      const trouve = nouveau && nouveau.voyages.find((x) => x.nom === nom);
      if (trouve) { dep.voyage = trouve.id; dep.voyageCategorie = null; ecrireMemoire('depenses_voyage', String(trouve.id)); await dessinerDepenses(); }
    }
  });

  const suppression = v ? el('section', { class: 'carte formulaire' },
    nbLignes ? el('p', { class: 'aide', text: 'Pour supprimer ce voyage, supprime ou déplace d\'abord ses dépenses.' })
      : el('button', { type: 'button', class: 'bouton-danger', onclick: (e) => {
        // en deux touchers, comme ailleurs
        if (!e.target.dataset.confirme) { e.target.dataset.confirme = '1'; e.target.textContent = 'Toucher encore pour supprimer'; return; }
        dep.voyage = null;
        ecrireDepense(client.from('voyages').delete().eq('id', v.id), v.nom + ' : supprimé');
      } }, 'Supprimer ce voyage')) : null;

  ouvrirFeuille(v ? 'Modifier le voyage' : 'Nouveau voyage', formulaire, suppression);
}

// Ajouter une catégorie (commune à tous les voyages), à la fin de la liste
function feuilleCategorieVoyage(listes) {
  const champNom = el('input', { id: 'voycat-nom', autocomplete: 'off', maxlength: '40' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'La catégorie sera proposée pour tous les voyages.' }),
    ...champ('voycat-nom', 'Nom (ex. Location voiture)', champNom),
    erreur,
    el('button', { type: 'submit', class: 'bouton-principal' }, 'Ajouter'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = champNom.value.trim();
    if (nom.length < 1 || nom.length > 40) { erreur.textContent = 'Nom obligatoire (40 caractères maximum).'; return; }
    if (listes.voyageCategories.some((x) => x.nom.toLowerCase() === nom.toLowerCase())) { erreur.textContent = 'Cette catégorie existe déjà.'; return; }
    const ordre = Math.max(0, ...listes.voyageCategories.map((x) => x.ordre)) + 1;
    ecrireDepense(client.from('voyage_categories').insert({ nom, ordre }), nom + ' : catégorie ajoutée');
  });
  ouvrirFeuille('Nouvelle catégorie de voyage', formulaire);
}
