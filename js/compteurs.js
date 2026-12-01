// Onglet Compteurs : vue Mois (encoder un relevé) et vue Année (consommations, avec l'année d'avant).
// Comme dans l'Excel, une consommation va dans la colonne du mois du relevé (relevé du 1/12 → Déc).

const cpt = {
  vue: 'mois',          // 'mois' ou 'annee'
  date: null,           // date du relevé affiché
  annee: null,
  occupe: false,
  conteneur: null
};

ONGLETS.compteurs = {
  async afficher(conteneur) {
    cpt.conteneur = conteneur;
    if (!cpt.date) cpt.date = aujourdhui();
    await dessinerCompteurs();
  }
};

// "1.004,5", "81.237" ou "4633.26" → 1004.5, 81237, 4633.26 ; sinon null (3 décimales au plus)
function lireIndex(texte) {
  const propre = nombreTape(texte);
  if (propre === null || !/^\d{1,11}(\.\d{1,3})?$/.test(propre)) return null;
  return Number(propre);
}
function nombre(x, decimales = 3) {
  return Number(x).toLocaleString(FORMAT_NOMBRE, { maximumFractionDigits: decimales });
}
function signeNombre(x, decimales = 3) {
  return (x >= 0 ? '+ ' : '− ') + nombre(Math.abs(x), decimales);
}
// Écart entre deux dates "AAAA-MM-JJ", en jours
function joursEntre(a, b) {
  return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
}

// Petit point orange sur l'onglet tant que le relevé du mois n'est pas fait
async function rappelCompteurs() {
  const { count, error } = await client.from('releves').select('id', { count: 'exact', head: true }).gte('date', moisDe(aujourdhui()));
  const bouton = document.querySelector('.onglets button[data-onglet="compteurs"]');
  if (!error && bouton) bouton.classList.toggle('a-faire', count === 0);
  return !error && count === 0;
}

async function dessinerCompteurs() {
  const c = cpt.conteneur;
  const choix = el('div', { class: 'segments', role: 'group', 'aria-label': 'Vue' },
    el('button', { type: 'button', 'aria-pressed': String(cpt.vue === 'mois'), onclick: () => { cpt.vue = 'mois'; dessinerCompteurs(); } }, 'Mois'),
    el('button', { type: 'button', 'aria-pressed': String(cpt.vue === 'annee'), onclick: () => { cpt.vue = 'annee'; cpt.annee = Number(cpt.date.slice(0, 4)); dessinerCompteurs(); } }, 'Année'));

  const [compteurs, conso] = await Promise.all([
    demander(client.from('compteurs').select('*').order('ordre').order('id')),
    demanderTout(() => client.from('v_consommations').select('compteur_id, date, valeur, nouveau_compteur, conso, jours, par_jour, anomalie')
      .order('date').order('compteur_id'))
  ]);
  if (compteurs === null || conso === null) return;
  if (cpt.vue === 'annee') dessinerAnneeCompteurs(c, choix, compteurs, conso);
  else await dessinerMoisCompteurs(c, choix, compteurs, conso);
}

// Consommation d'un compteur dans le mois "m" (relevés datés de ce mois-là) ; null si aucun relevé
function consoDuMois(conso, id, m) {
  const ici = conso.filter((r) => r.compteur_id === id && r.date >= m && r.date < ajouterMois(m, 1));
  if (ici.length === 0 || ici.some((r) => r.conso === null)) return null;
  return ici.reduce((s, r) => s + Number(r.conso), 0);
}

// ---------- Vue Mois : encoder un relevé ----------

async function dessinerMoisCompteurs(c, choix, compteurs, conso) {
  const date = cpt.date;
  const actifs = compteurs.filter((x) => x.actif);
  const champDate = el('input', { id: 'cpt-date', type: 'date', value: date, 'aria-label': 'Date du relevé' });
  champDate.addEventListener('change', () => { if (champDate.value) { cpt.date = champDate.value; dessinerCompteurs(); } });
  const boutonEnregistrer = el('button', { type: 'button', class: 'bouton-fonce', onclick: () => enregistrer() }, 'Enregistrer le relevé');
  const entete = enTete('Compteurs', [choix, el('label', { for: 'cpt-date', class: 'aide cpt-date-label', text: 'Relevé du' }), champDate], [boutonEnregistrer]);

  const aFaire = await rappelCompteurs();
  const existant = conso.some((r) => r.date === date);
  const bandeau = existant
    ? el('p', { class: 'cpt-bandeau info', text: 'Un relevé existe déjà à cette date : les index s\'affichent et peuvent être corrigés.' })
    : (aFaire ? el('p', { class: 'cpt-bandeau', text: 'Relevé du mois à faire.' }) : null);

  // Une ligne de saisie par compteur
  const lignes = actifs.map((x) => {
    const avant = conso.filter((r) => r.compteur_id === x.id && r.date < date).pop() || null;
    const ici = conso.find((r) => r.compteur_id === x.id && r.date === date) || null;
    // Consommation habituelle par jour : moyenne des 3 derniers relevés normaux
    const derniers = conso.filter((r) => r.compteur_id === x.id && r.date < date && r.par_jour !== null && !r.anomalie).slice(-3);
    const habituel = derniers.length ? derniers.reduce((s, r) => s + Number(r.par_jour), 0) / derniers.length : null;
    const saisie = el('input', { id: 'cpt-' + x.id, inputmode: 'decimal', autocomplete: 'off', class: 'a-droite cpt-saisie',
      placeholder: 'à taper', value: ici ? String(Number(ici.valeur)).replace('.', ',') : '' });
    return { x, avant, ici, habituel, saisie, nouveau: ici ? ici.nouveau_compteur : false };
  });

  // Ce que montre chaque ligne pendant la saisie : différence, alerte
  function etat(l) {
    const v = lireIndex(l.saisie.value);
    if (l.saisie.value.trim() === '') return { vide: true };
    if (v === null) return { invalide: true };
    if (!l.avant) return { v, premier: true };
    if (l.nouveau) return { v, nouveau: true };
    const diff = v - Number(l.avant.valeur);
    const jours = joursEntre(l.avant.date, date);
    const parJour = jours > 0 ? diff / jours : null;
    return { v, diff, jours, parJour, bas: diff < 0, haut: diff >= 0 && l.habituel && parJour !== null && parJour > 3 * l.habituel && diff > 0 };
  }

  const zones = {}; // id du compteur → éléments à mettre à jour
  function majLigne(l) {
    const e = etat(l);
    const z = zones[l.x.id];
    l.saisie.classList.toggle('alerte-saisie', !!e.bas);
    z.diff.textContent = e.vide ? '—' : e.invalide ? 'chiffre ?' : e.premier ? 'premier relevé' : e.nouveau ? 'nouveau compteur'
      : signeNombre(e.diff) + (z.unite ? ' ' + l.x.unite : '');
    z.diff.className = 'chiffre cpt-diff' + (e.bas ? ' alerte' : '');
    if (z.detail) z.detail.textContent = e.diff !== undefined && !e.bas && e.jours ? 'en ' + e.jours + ' jours · ' + nombre(e.parJour, 2) + ' par jour' : '';
    remplir(z.alerte,
      e.bas ? el('div', { class: 'cpt-alerte' },
        el('span', {}, el('strong', { text: l.x.nom + ' est plus bas que le dernier relevé. ' }), 'Un compteur ne recule jamais : faute de frappe, ou compteur remplacé ?'),
        el('button', { type: 'button', class: 'bouton-alerte petit', onclick: () => { l.saisie.focus(); l.saisie.select(); } }, 'Corriger'),
        el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => { l.nouveau = true; toutMettreAJour(); } }, 'Compteur remplacé')) : null,
      l.nouveau && !e.vide ? el('div', { class: 'cpt-alerte info' },
        el('span', { text: 'Compteur remplacé : pas de consommation calculée pour ce relevé.' }),
        el('button', { type: 'button', class: 'bouton-secondaire petit', onclick: () => { l.nouveau = false; toutMettreAJour(); } }, 'Annuler')) : null,
      e.haut ? el('p', { class: 'cpt-attention', text: 'Beaucoup plus que d\'habitude (' + nombre(e.parJour, 2) + ' par jour au lieu de ~' + nombre(l.habituel, 2) + ') : vérifie le chiffre. Tu peux enregistrer quand même.' }) : null);
  }

  // Comparaison avec le même mois de l'année d'avant
  const moisAvant = ajouterMois(moisDe(date), -12);
  const texteComparaison = (actuel, avant) => {
    if (avant === null) return nomMois(moisAvant) + ' : pas de relevé';
    if (actuel === null) return nomMois(moisAvant) + ' : ' + nombre(avant, 1);
    if (avant === 0) return nomMois(moisAvant) + ' : 0';
    const pct = Math.round((actuel - avant) / Math.abs(avant) * 100);
    return nomMois(moisAvant) + ' : ' + nombre(avant, 1) + ' · ' + (pct === 0 ? 'pareil' : Math.abs(pct) + ' % de ' + (pct > 0 ? 'plus' : 'moins'));
  };

  // Eau et gaz (un compteur par groupe) : une carte chacun ; électricité : un tableau
  const groupes = [...new Set(actifs.map((x) => x.groupe))];
  const cartes = [];
  let carteElec = null;
  const nets = {};
  groupes.forEach((g) => {
    const siens = lignes.filter((l) => l.x.groupe === g);
    if (siens.length === 1) {
      const l = siens[0];
      const diff = el('span', { class: 'chiffre cpt-diff' });
      const detail = el('span', { class: 'aide' });
      const comparaison = el('span', { class: 'aide' });
      const alerte = el('div');
      zones[l.x.id] = { diff, detail, alerte, unite: true, comparaison };
      cartes.push(el('section', { class: 'carte cpt-carte' },
        el('div', { class: 'cpt-carte-haut' }, el('h2', { text: l.x.nom }), el('span', { class: 'aide', text: 'en ' + l.x.unite })),
        el('span', { class: 'aide', text: l.avant ? 'Dernier relevé le ' + jourCourt(l.avant.date) + ' : ' : 'Aucun relevé avant cette date' },
          l.avant ? el('strong', { class: 'chiffre', text: nombre(l.avant.valeur) }) : null),
        el('div', { class: 'cpt-saisie-ligne' }, el('label', { for: 'cpt-' + l.x.id, text: 'Nouvel index' }), l.saisie),
        alerte,
        el('div', { class: 'cpt-resultat' }, el('span', {}, diff, ' ', detail), comparaison)));
      l.comparer = () => {
        const e = etat(l);
        comparaison.textContent = texteComparaison(e.diff !== undefined && !e.bas ? e.diff : null, consoDuMois(conso, l.x.id, moisAvant));
      };
    } else {
      // Électricité : 4 registres, puis les nets (prélevé − injecté)
      const rangs = siens.map((l) => {
        const diff = el('span', { class: 'chiffre a-droite cpt-diff' });
        const alerte = el('div', { class: 'cpt-alerte-ligne' });
        zones[l.x.id] = { diff, alerte, unite: false };
        return [el('div', { class: 'cpt-registre' },
          el('label', { for: 'cpt-' + l.x.id, text: l.x.nom }),
          el('span', { class: 'chiffre a-droite', text: l.avant ? nombre(l.avant.valeur) : '—' }),
          l.saisie, diff), alerte];
      }).flat();
      nets.jour = el('div', { class: 'chiffre cpt-net-chiffre' });
      nets.nuit = el('div', { class: 'chiffre cpt-net-chiffre' });
      nets.compare = el('div', { class: 'chiffre cpt-net-chiffre' });
      nets.lignes = siens;
      const avantDate = siens.map((l) => l.avant && l.avant.date).filter(Boolean).sort().pop();
      carteElec = el('section', { class: 'carte cpt-elec' },
        el('div', { class: 'cpt-carte-haut' }, el('h2', { text: g }),
          el('span', { class: 'aide', text: 'en ' + siens[0].x.unite + (avantDate ? ' · dernier relevé le ' + jourCourt(avantDate) : '') })),
        el('div', { class: 'cpt-registre cpt-titres' },
          el('span', { text: 'Registre' }), el('span', { class: 'a-droite', text: 'Dernier index' }),
          el('span', { class: 'a-droite', text: 'Nouvel index' }), el('span', { class: 'a-droite', text: 'Différence' })),
        ...rangs,
        el('div', { class: 'cpt-nets' },
          el('div', { class: 'cpt-net' }, el('div', { class: 'aide', text: 'Net jour (prélevé − injecté)' }), nets.jour),
          el('div', { class: 'cpt-net' }, el('div', { class: 'aide', text: 'Net nuit' }), nets.nuit),
          el('div', { class: 'cpt-net' }, el('div', { class: 'aide', text: nomMois(moisAvant) + ', net total' }), nets.compare)));
    }
  });

  // Nets de l'électricité : prélevé − injecté, pour le jour et pour la nuit
  function majNets() {
    if (!nets.lignes) return;
    const diffDe = (sens, periode) => {
      const l = nets.lignes.find((x) => x.x.sens === sens && x.x.periode === periode);
      if (!l) return null;
      const e = etat(l);
      return e.diff !== undefined && !e.bas ? e.diff : null;
    };
    const net = (periode) => {
      const p = diffDe('preleve', periode), i = diffDe('injecte', periode);
      return p === null || i === null ? null : p - i;
    };
    [['jour', nets.jour], ['nuit', nets.nuit]].forEach(([periode, zone]) => {
      const n = net(periode);
      zone.textContent = n === null ? '—' : nombre(n, 1) + ' kWh';
      zone.classList.toggle('vide-total', n === null);
    });
    // Net total de l'année d'avant : somme prélevé − injecté du même mois
    const parSens = (sens) => nets.lignes.filter((l) => l.x.sens === sens).map((l) => consoDuMois(conso, l.x.id, moisAvant));
    const p = parSens('preleve'), i = parSens('injecte');
    nets.compare.textContent = [...p, ...i].some((x) => x === null) ? '—'
      : nombre(p.reduce((s, x) => s + x, 0) - i.reduce((s, x) => s + x, 0), 0) + ' kWh';
  }

  function toutMettreAJour() {
    lignes.forEach((l) => { majLigne(l); if (l.comparer) l.comparer(); });
    majNets();
  }
  lignes.forEach((l) => l.saisie.addEventListener('input', toutMettreAJour));
  toutMettreAJour();

  async function enregistrer() {
    const faux = lignes.find((l) => etat(l).invalide);
    if (faux) { afficherMessage(faux.x.nom + ' : index invalide (ex. 1009,5).', true); faux.saisie.focus(); return; }
    const bas = lignes.find((l) => etat(l).bas);
    if (bas) { afficherMessage(bas.x.nom + ' : plus bas que le dernier relevé. Corrige, ou touche « Compteur remplacé ».', true); bas.saisie.focus(); return; }
    if (lignes.every((l) => etat(l).vide) && !existant) { afficherMessage('Tape au moins un index.', true); return; }
    if (cpt.occupe) return;
    cpt.occupe = true;
    try {
      const envoi = lignes.map((l) => ({ id: l.x.id, valeur: etat(l).vide ? null : lireIndex(l.saisie.value), nouveau: l.nouveau }));
      if (!await lancer('enregistrer_releves', { p_date: date, p_valeurs: envoi })) return;
      afficherMessage('Relevé du ' + jourCourt(date) + ' enregistré');
      await dessinerCompteurs();
    } finally {
      cpt.occupe = false;
    }
  }

  remplir(c, entete, bandeau, el('div', { class: 'cpt-zone' }, el('div', { class: 'cpt-cartes' }, ...cartes), carteElec));
}

// ---------- Vue Année ----------

function dessinerAnneeCompteurs(c, choix, compteurs, conso) {
  const premiere = Math.min(Number(aujourdhui().slice(0, 4)), ...conso.map((r) => Number(r.date.slice(0, 4))));
  const derniere = Number(aujourdhui().slice(0, 4));
  if (!cpt.annee) cpt.annee = derniere;
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année précédente', disabled: cpt.annee <= premiere,
      onclick: () => { cpt.annee -= 1; dessinerCompteurs(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte annee' }, String(cpt.annee)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année suivante', disabled: cpt.annee >= derniere,
      onclick: () => { cpt.annee += 1; dessinerCompteurs(); } }, icone('droite')));
  const entete = enTete('Compteurs', [choix, selecteur]);
  const moisDeLAnnee = (a) => Array.from({ length: 12 }, (_, i) => a + '-' + String(i + 1).padStart(2, '0') + '-01');
  const mois = moisDeLAnnee(cpt.annee);
  const moisAvant = moisDeLAnnee(cpt.annee - 1);

  // Le relevé d'un mois (pour les points et les anomalies)
  const relevesDuMois = (ids, m) => conso.filter((r) => ids.includes(r.compteur_id) && r.date >= m && r.date < ajouterMois(m, 1));
  const caseDe = (ids, m, valeur) => {
    const ici = relevesDuMois(ids, m);
    const anomalie = ici.some((r) => r.anomalie);
    const double = ici.some((r) => r.jours !== null && r.jours > 45); // relevé manquant avant : couvre deux mois
    return el('span', { class: 'chiffre rent-case cpt-case' + (anomalie ? ' anomalie' : valeur === null ? ' vide-total' : valeur < 0 ? ' plus-texte' : '') },
      anomalie ? '!' : valeur === null ? '—' : (valeur < 0 ? '− ' : '') + nombre(Math.abs(Math.round(valeur)), 0),
      double && !anomalie ? el('span', { class: 'point-special point-orange', role: 'img', 'aria-label': 'relevé manquant, couvre deux mois' }) : null);
  };

  // Lignes : eau, gaz, puis les nets de l'électricité
  const actifs = compteurs.filter((x) => x.actif || conso.some((r) => r.compteur_id === x.id));
  const rangs = [];
  [...new Set(actifs.map((x) => x.groupe))].forEach((g) => {
    const siens = actifs.filter((x) => x.groupe === g);
    if (siens.length === 1) {
      const x = siens[0];
      rangs.push({ nom: x.nom, unite: x.unite, ids: [x.id], valeur: (m) => consoDuMois(conso, x.id, m) });
    } else {
      const net = (periode) => (m) => {
        const p = siens.filter((x) => x.sens === 'preleve' && (!periode || x.periode === periode)).map((x) => consoDuMois(conso, x.id, m));
        const i = siens.filter((x) => x.sens === 'injecte' && (!periode || x.periode === periode)).map((x) => consoDuMois(conso, x.id, m));
        if ([...p, ...i].some((v) => v === null) || p.length === 0) return null;
        return p.reduce((s, v) => s + v, 0) - i.reduce((s, v) => s + v, 0);
      };
      const ids = siens.map((x) => x.id);
      rangs.push({ nom: g + ' · net jour', unite: siens[0].unite, ids, valeur: net('jour') });
      rangs.push({ nom: g + ' · net nuit', unite: siens[0].unite, ids, valeur: net('nuit') });
      rangs.push({ nom: g + ' · net total', unite: siens[0].unite, ids, valeur: net(null) });
    }
  });

  const total = (valeurs) => (valeurs.every((v) => v === null) ? '—' : nombre(Math.round(valeurs.reduce((s, v) => s + (v || 0), 0)), 0));
  const enteteGrille = el('div', { class: 'grille-ligne cpt-ligne grille-entete' },
    el('span', { text: 'Consommation' }),
    ...mois.map((m, i) => el('button', {
      type: 'button', class: 'grille-mois' + (m === moisDe(aujourdhui()) ? ' courant' : ''), 'aria-label': 'Ouvrir le relevé ' + deMois(m),
      onclick: () => {
        const r = conso.find((x) => x.date >= m && x.date < ajouterMois(m, 1));
        cpt.date = r ? r.date : m;
        cpt.vue = 'mois';
        dessinerCompteurs();
      }
    }, MOIS_COURTS[i])),
    el('span', { class: 'a-droite', text: 'Total' }));
  const corps = rangs.flatMap((r) => {
    const valeurs = mois.map(r.valeur);
    const avant = moisAvant.map(r.valeur);
    return [
      el('div', { class: 'grille-ligne cpt-ligne cpt-rang' },
        el('span', { class: 'grille-nom' }, el('strong', { text: r.nom }), el('span', { class: 'aide bloc', text: r.unite })),
        ...mois.map((m, i) => caseDe(r.ids, m, valeurs[i])),
        el('span', { class: 'chiffre a-droite rent-total', text: total(valeurs) })),
      el('div', { class: 'grille-ligne cpt-ligne cpt-avant' },
        el('span', { class: 'grille-nom aide', text: String(cpt.annee - 1) }),
        ...avant.map((v) => el('span', { class: 'chiffre rent-case aide', text: v === null ? '—' : nombre(Math.round(v), 0) })),
        el('span', { class: 'chiffre a-droite aide', text: total(avant) }))];
  });

  const legende = el('div', { class: 'legende' },
    el('span', {}, el('span', { class: 'point-special point-orange legende-point' }), 'relevé manquant : la consommation couvre deux mois'),
    el('span', {}, el('span', { class: 'cpt-legende-anomalie', text: '!' }), 'index plus bas que le précédent : touche le mois pour corriger'));
  remplir(c, entete, legende,
    el('div', { class: 'carte grille-cadre' }, el('div', { class: 'grille cpt-grille' }, enteteGrille, ...corps)),
    el('p', { class: 'aide', text: 'Colonne = mois du relevé, comme dans l\'Excel (le relevé du 1/12 compte surtout novembre). Un net négatif : les panneaux ont injecté plus que ce qui a été prélevé.' }));
}
