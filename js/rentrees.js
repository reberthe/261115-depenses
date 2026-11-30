// Onglet Rentrées : vue Mois (3 colonnes : Jérôme, Régine, Divers), vue Année (la grille) et fenêtre « + Rentrée ».
// Régine tape elle-même chaque salaire : rien n'est préparé tout seul.

const rent = {
  vue: 'mois',          // 'mois' ou 'annee'
  mois: null,           // mois affiché, "AAAA-MM-01"
  annee: null,          // année affichée dans la vue Année
  depart: null,
  listes: null,         // sources et comptes
  mobile: 'jerome',     // colonne affichée sur iPhone
  occupe: false,
  conteneur: null
};

const GROUPES_RENTREES = [['jerome', 'Jérôme'], ['regine', 'Régine'], ['divers', 'Divers']];
const NATURES = [['normal', 'Normal'], ['pecule', 'Pécule de vacances'], ['treizieme', '13e mois'], ['prime', 'Prime']];

ONGLETS.rentrees = {
  async afficher(conteneur) {
    rent.conteneur = conteneur;
    if (!rent.mois) rent.mois = moisDe(aujourdhui());
    if (!rent.depart) {
      const p = await demander(client.from('parametres').select('date_depart').single());
      rent.depart = p ? p.date_depart : rent.mois;
    }
    await dessinerRentrees();
  }
};

function moisPermisRent(mois) {
  const fin = (Number(aujourdhui().slice(0, 4)) + 1) + '-12-01';
  return mois >= rent.depart && mois <= fin;
}

async function listesRentrees() {
  if (rent.listes) return rent.listes;
  const [sources, comptes] = await Promise.all([
    demander(client.from('sources').select('id, nom, groupe, est_salaire, compte_defaut_id, actif').order('ordre').order('id')),
    demander(client.from('comptes').select('id, nom, type, actif').order('ordre').order('id'))
  ]);
  if (!sources || !comptes) return null;
  rent.listes = { sources, comptes };
  return rent.listes;
}

// Le groupe d'une rentrée : celui de sa source, ou Divers pour une rentrée ponctuelle
function groupeDe(o, listes) {
  const s = listes.sources.find((x) => x.id === o.source_id);
  return s ? s.groupe : 'divers';
}
function titreRentree(o, listes) {
  const s = listes.sources.find((x) => x.id === o.source_id);
  return s ? s.nom : (o.note || 'Rentrée');
}

async function dessinerRentrees() {
  const c = rent.conteneur;
  const choix = el('div', { class: 'segments', role: 'group', 'aria-label': 'Vue' },
    el('button', { type: 'button', 'aria-pressed': String(rent.vue === 'mois'), onclick: () => { rent.vue = 'mois'; dessinerRentrees(); } }, 'Mois'),
    el('button', { type: 'button', 'aria-pressed': String(rent.vue === 'annee'), onclick: () => { rent.vue = 'annee'; rent.annee = Number(rent.mois.slice(0, 4)); dessinerRentrees(); } }, 'Année'));
  const ajouter = el('button', { type: 'button', class: 'bouton-fonce', onclick: () => feuilleRentree(null) }, '+ Rentrée');
  if (rent.vue === 'annee') {
    await dessinerAnneeRentrees(c, choix, ajouter);
    return;
  }

  const precedent = ajouterMois(rent.mois, -1);
  const suivant = ajouterMois(rent.mois, 1);
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois précédent', disabled: !moisPermisRent(precedent),
      onclick: () => { rent.mois = precedent; dessinerRentrees(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte' }, nomMois(rent.mois)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Mois suivant', disabled: !moisPermisRent(suivant),
      onclick: () => { rent.mois = suivant; dessinerRentrees(); } }, icone('droite')));
  const entete = enTete('Rentrées', [choix, selecteur], [ajouter]);

  const [lignes, listes] = await Promise.all([
    demander(client.from('operations').select('id, date, montant, type, statut, compte_id, source_id, nature, note')
      .eq('type', 'rentree').eq('statut', 'confirme').gte('date', rent.mois).lt('date', suivant).order('date').order('id')),
    listesRentrees()
  ]);
  if (lignes === null || listes === null) return;

  const total = lignes.reduce((s, o) => s + o.montant, 0);
  const totaux = GROUPES_RENTREES.map(([g]) => lignes.filter((o) => groupeDe(o, listes) === g).reduce((s, o) => s + o.montant, 0));
  const resume = el('div', { class: 'resume' },
    carteChiffre('Total ' + deMois(rent.mois), euros(total), 'fonce'),
    ...GROUPES_RENTREES.map(([, nom], i) => carteChiffre(nom, euros(totaux[i]))));

  const choixMobile = el('div', { class: 'dep-choix', role: 'group', 'aria-label': 'Colonne affichée' },
    ...GROUPES_RENTREES.map(([g, nom]) => el('button', {
      type: 'button', class: 'puce', 'aria-pressed': String(g === rent.mobile), onclick: () => { rent.mobile = g; dessinerRentrees(); }
    }, nom)));

  const colonnes = el('div', { class: 'personnes' }, ...GROUPES_RENTREES.map(([g, nom]) => {
    const siennes = lignes.filter((o) => groupeDe(o, listes) === g);
    return el('section', { class: 'carte personne' + (g === rent.mobile ? '' : ' cachee-mobile') },
      el('div', { class: 'personne-haut' }, el('h2', { text: nom })),
      el('div', { class: 'personne-lignes' },
        siennes.length === 0 ? el('p', { class: 'aide personne-vide', text: 'Rien ce mois-ci.' }) : null,
        ...siennes.map((o) => ligneRentree(o, listes))));
  }));

  remplir(c, entete, resume, choixMobile, colonnes);
}

function ligneRentree(o, listes) {
  const compte = listes.comptes.find((x) => x.id === o.compte_id);
  const nature = NATURES.find(([v]) => v === o.nature);
  const badge = !o.source_id ? 'ponctuelle' : (nature && o.nature !== 'normal' ? nature[1] : null);
  return el('button', { type: 'button', class: 'dep-ligne', onclick: () => feuilleRentree(o) },
    el('span', { class: 'dep-ligne-haut' },
      el('span', { class: 'dep-libelle' }, titreRentree(o, listes), badge ? el('span', { class: 'badge enveloppe rent-badge', text: badge }) : null),
      el('span', { class: 'chiffre dep-montant plus', text: '+ ' + euros(o.montant) })),
    el('span', { class: 'aide dep-detail', text: jourCourt(o.date) + ' · ' + (compte ? compte.nom : '') + (o.source_id && o.note ? ' · ' + o.note : '') }));
}

// ---------- Fenêtre « + Rentrée » / modifier ----------

async function feuilleRentree(op) {
  const listes = await listesRentrees();
  if (!listes) return;
  const f = {
    source: op ? (op.source_id ? String(op.source_id) : 'ponctuelle') : null,
    nature: op && op.nature ? op.nature : 'normal'
  };
  const actifs = listes.comptes.filter((x) => x.actif || (op && x.id === op.compte_id));
  const compte = menu('rent-compte', [...actifs.filter((x) => x.type === 'banque'), ...actifs.filter((x) => x.type !== 'banque')]
    .map((x) => [String(x.id), x.nom]), op ? op.compte_id : (actifs.find((x) => x.type === 'banque') || {}).id);
  const champMontant = el('input', { id: 'rent-montant', class: 'montant-grand', inputmode: 'decimal', autocomplete: 'off',
    'aria-label': 'Montant', value: op ? montantPourChamp(op.montant) : '' });
  const champDate = el('input', { id: 'rent-date', type: 'date', value: op ? op.date : aujourdhui() });
  const champNote = el('input', { id: 'rent-note', autocomplete: 'off', maxlength: '200', value: op && op.note ? op.note : '' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const zoneSource = el('section', { class: 'carte formulaire' });
  const zoneNature = el('section', { class: 'carte formulaire' });

  const sourceChoisie = () => listes.sources.find((x) => String(x.id) === f.source);

  function dessinerSource() {
    const puce = (valeur, texte, classe = '') => el('button', {
      type: 'button', class: 'puce fonce ' + classe, 'aria-pressed': String(f.source === valeur),
      onclick: () => {
        f.source = valeur;
        const s = sourceChoisie();
        if (s && s.compte_defaut_id) compte.value = String(s.compte_defaut_id); // compte habituel de la source
        dessinerSource();
      }
    }, texte);
    const visibles = (g) => listes.sources.filter((x) => x.groupe === g && (x.actif || String(x.id) === f.source));
    const s = sourceChoisie();
    remplir(zoneSource,
      el('h3', { text: 'Source' }),
      ...GROUPES_RENTREES.flatMap(([g, nom]) => [
        el('span', { class: 'sous-titre', text: nom }),
        el('div', { class: 'puces' }, ...visibles(g).map((x) => puce(String(x.id), x.nom)),
          g === 'divers' ? puce('ponctuelle', 'Autre (ponctuelle)…', 'poche') : null)]),
      s && s.nom === 'Ventes' ? el('p', { class: 'aide', text: 'Objet du foyer ici. Objet perso → onglet Dépenses, dans l\'enveloppe de la personne.' }) : null,
      f.source === 'ponctuelle' ? el('p', { class: 'aide', text: 'Écris ce que c\'est dans la note (ex. remboursement assurance).' }) : null);
    // Nature : seulement pour un salaire
    zoneNature.hidden = !(s && s.est_salaire);
    remplir(zoneNature,
      el('h3', { text: 'Nature du versement' }),
      el('div', { class: 'segments segments-large', role: 'group', 'aria-label': 'Nature' },
        ...NATURES.map(([v, t]) => el('button', { type: 'button', 'aria-pressed': String(f.nature === v), onclick: () => { f.nature = v; dessinerSource(); } }, t))));
  }
  dessinerSource();

  async function enregistrer() {
    erreur.textContent = '';
    if (!f.source) { erreur.textContent = 'Choisis la source.'; return; }
    const montant = lireMontant(champMontant.value);
    if (!montant) { erreur.textContent = 'Montant invalide (ex. 3300 ou 3300,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    const note = champNote.value.trim() || null;
    if (f.source === 'ponctuelle' && !note) { erreur.textContent = 'Pour une rentrée ponctuelle, écris ce que c\'est dans la note.'; return; }
    const s = sourceChoisie();
    const ligne = {
      date: champDate.value, montant, compte_id: Number(compte.value), note,
      source_id: s ? s.id : null,
      nature: s && s.est_salaire ? f.nature : null
    };
    const requete = op
      ? client.from('operations').update(ligne).eq('id', op.id)
      : client.from('operations').insert({ ...ligne, type: 'rentree' });
    await ecrireRentree(requete, op ? 'Rentrée modifiée' : 'Rentrée enregistrée');
  }

  let confirme = false;
  const supprimer = op ? el('button', { type: 'button', class: 'bouton-danger', onclick: (e) => {
    if (!confirme) { confirme = true; e.target.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireRentree(client.from('operations').delete().eq('id', op.id), 'Rentrée supprimée');
  } }, 'Supprimer') : null;

  const formulaire = el('form', { class: 'formulaire dep-formulaire' },
    zoneSource, zoneNature,
    el('section', { class: 'carte' },
      el('div', { class: 'dep-montant-ligne' }, champMontant, el('span', { class: 'euro', text: '€' })),
      ...champ('rent-date', 'Date', champDate),
      ...champ('rent-compte', 'Arrive sur', compte)),
    el('section', { class: 'carte formulaire' }, ...champ('rent-note', 'Note', champNote)),
    erreur,
    el('div', { class: 'boutons' }, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'), supprimer));
  formulaire.addEventListener('submit', (e) => { e.preventDefault(); enregistrer(); });
  ouvrirFeuille(op ? 'Modifier la rentrée' : 'Nouvelle rentrée', formulaire);
}

async function ecrireRentree(requete, message) {
  if (rent.occupe) return false;
  rent.occupe = true;
  try {
    if (!await reussir(requete)) return false;
    fermerFeuille();
    afficherMessage(message);
    await dessinerRentrees();
    return true;
  } finally {
    rent.occupe = false;
  }
}

// ---------- Vue Année : une ligne par source, une colonne par mois ----------

async function dessinerAnneeRentrees(c, choix, ajouter) {
  const premiere = Number(rent.depart.slice(0, 4));
  const derniere = Number(aujourdhui().slice(0, 4)) + 1;
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année précédente', disabled: rent.annee <= premiere,
      onclick: () => { rent.annee -= 1; dessinerRentrees(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte annee' }, String(rent.annee)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année suivante', disabled: rent.annee >= derniere,
      onclick: () => { rent.annee += 1; dessinerRentrees(); } }, icone('droite')));
  const entete = enTete('Rentrées', [choix, selecteur], [ajouter]);

  const [lignes, listes] = await Promise.all([
    demanderTout(() => client.from('operations').select('id, date, montant, source_id, nature')
      .eq('type', 'rentree').eq('statut', 'confirme')
      .gte('date', rent.annee + '-01-01').lt('date', (rent.annee + 1) + '-01-01').order('date').order('id')),
    listesRentrees()
  ]);
  if (lignes === null || listes === null) return;

  const mois = Array.from({ length: 12 }, (_, i) => rent.annee + '-' + String(i + 1).padStart(2, '0') + '-01');
  const moisCourant = moisDe(aujourdhui());
  const dansMois = (o, m) => o.date >= m && o.date < ajouterMois(m, 1);
  const somme = (liste) => liste.reduce((s, o) => s + o.montant, 0);
  const rond = (x) => (x ? eurosRonds(x) : '—'); // un mois vide affiche « — »

  const enteteGrille = el('div', { class: 'grille-ligne rent-ligne grille-entete' },
    el('span', { text: 'Source' }),
    ...mois.map((m, i) => el('button', {
      type: 'button', class: 'grille-mois' + (m === moisCourant ? ' courant' : ''), disabled: !moisPermisRent(m),
      'aria-label': 'Voir ' + nomMois(m), onclick: () => { rent.mois = m; rent.vue = 'mois'; dessinerRentrees(); }
    }, MOIS_COURTS[i])),
    el('span', { class: 'a-droite', text: 'Total' }));

  // Une ligne par source (y compris une source arrêtée qui a des rentrées), plus « Ponctuelles » dans Divers
  const corps = [];
  const totalMois = mois.map(() => 0);
  GROUPES_RENTREES.forEach(([g, nom]) => {
    const rangs = listes.sources.filter((s) => s.groupe === g && (s.actif || lignes.some((o) => o.source_id === s.id)))
      .map((s) => ({ nom: s.nom, siennes: lignes.filter((o) => o.source_id === s.id) }));
    if (g === 'divers') rangs.push({ nom: 'Ponctuelles', siennes: lignes.filter((o) => o.source_id === null) });
    const duGroupe = rangs.flatMap((r) => r.siennes);
    corps.push(el('div', { class: 'grille-ligne rent-ligne rent-groupe' },
      el('span', { class: 'grille-nom', text: nom }),
      ...mois.map((m) => el('span', { class: 'chiffre rent-case', text: rond(somme(duGroupe.filter((o) => dansMois(o, m)))) })),
      el('span', { class: 'chiffre a-droite', text: rond(somme(duGroupe)) })));
    rangs.forEach((r) => {
      corps.push(el('div', { class: 'grille-ligne rent-ligne' },
        el('span', { class: 'grille-nom', text: r.nom }),
        ...mois.map((m, i) => {
          const ici = r.siennes.filter((o) => dansMois(o, m));
          const s = somme(ici);
          totalMois[i] += s;
          const special = ici.some((o) => o.nature && o.nature !== 'normal');
          return el('span', { class: 'chiffre rent-case' + (s ? '' : ' vide-total') }, s ? eurosRonds(s) : '—',
            special ? el('span', { class: 'point-special', role: 'img', 'aria-label': 'contient un pécule, un 13e mois ou une prime' }) : null);
        }),
        el('span', { class: 'chiffre a-droite rent-total', text: rond(somme(r.siennes)) })));
    });
  });

  const pied = el('div', { class: 'grille-ligne rent-ligne rent-foyer' },
    el('span', { class: 'grille-nom', text: 'Total du foyer' }),
    ...totalMois.map((t) => el('span', { class: 'chiffre rent-case', text: rond(t) })),
    el('span', { class: 'chiffre a-droite', text: rond(somme(lignes)) }));

  const legende = el('div', { class: 'legende' },
    el('span', {}, el('span', { class: 'point-special legende-point' }), 'contient un pécule, un 13e mois ou une prime'));

  remplir(c, entete, legende, el('div', { class: 'carte grille-cadre' }, el('div', { class: 'grille rent-grille' }, enteteGrille, ...corps, pied)));
}
