// Onglet Avoirs, vue Placements : valeurs tapées une fois par mois, versements et retraits.
// Les placements ne comptent pas dans l'argent libre.

async function dessinerPlacements(c, choix) {
  if (!av.annee) av.annee = Number(aujourdhui().slice(0, 4));
  const premiere = Number(av.depart.slice(0, 4)) - 1; // l'année d'avant le départ, pour l'historique
  const derniere = Number(aujourdhui().slice(0, 4)) + 1;
  const selecteur = el('div', { class: 'selecteur-mois' },
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année précédente', disabled: av.annee <= premiere,
      onclick: () => { av.annee -= 1; dessinerAvoirs(); } }, icone('gauche')),
    el('span', { class: 'selecteur-texte annee' }, String(av.annee)),
    el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Année suivante', disabled: av.annee >= derniere,
      onclick: () => { av.annee += 1; dessinerAvoirs(); } }, icone('droite')));
  const moisCourant = moisDe(aujourdhui());
  const boutonValeurs = el('button', { type: 'button', class: 'bouton-fonce', onclick: () => feuilleValeurs(placements) },
    'Valeurs ' + deMois(moisCourant));
  const entete = enTete('Avoirs', [choix, selecteur], [boutonValeurs]);

  const debut = av.annee + '-01-01';
  const fin = (av.annee + 1) + '-01-01';
  const [placements, valeurs, mouvements] = await Promise.all([
    demander(client.from('placements').select('id, nom, ordre, actif').order('ordre').order('id')),
    demander(client.from('placements_valeurs').select('placement_id, mois, valeur, frais')
      .gte('mois', (av.annee - 1) + '-12-01').lt('mois', fin).order('mois')),
    demander(client.from('placements_mouvements').select('id, placement_id, date, montant, note, operation_id')
      .gte('date', debut).lt('date', fin).order('date').order('id'))
  ]);
  if (placements === null || valeurs === null || mouvements === null) return;

  const mois = Array.from({ length: 12 }, (_, i) => av.annee + '-' + String(i + 1).padStart(2, '0') + '-01');
  const somme = (liste, cle = 'montant') => liste.reduce((s, x) => s + x[cle], 0);

  // Chiffres de chaque placement pour l'année affichée
  const fiches = placements.map((p) => {
    const vals = valeurs.filter((v) => v.placement_id === p.id);
    const deLAnnee = vals.filter((v) => v.mois >= debut);
    const siens = mouvements.filter((m) => m.placement_id === p.id);
    // Gain = dernière valeur − valeur de référence − versements entre les deux (+ retraits)
    const ref = vals.find((v) => v.mois === (av.annee - 1) + '-12-01') || deLAnnee[0] || null;
    const dernier = deLAnnee.length ? deLAnnee[deLAnnee.length - 1] : null;
    let gain = null;
    if (ref && dernier && dernier !== ref) {
      const entre = siens.filter((m) => m.date >= ajouterMois(ref.mois, 1) && m.date < ajouterMois(dernier.mois, 1));
      gain = dernier.valeur - ref.valeur - somme(entre);
    }
    return { ...p, vals: deLAnnee, siens, dernier, gain, verse: somme(siens), frais: somme(deLAnnee, 'frais') };
  }).filter((p) => p.actif || p.vals.length || p.siens.length);

  if (fiches.length === 0) {
    remplir(c, entete, el('p', { class: 'vide', text: 'Aucun placement.' }));
    return;
  }
  if (!fiches.some((p) => p.id === av.placement)) av.placement = fiches[0].id;
  const choisi = fiches.find((p) => p.id === av.placement);

  const gains = fiches.filter((p) => p.gain !== null);
  const resume = el('div', { class: 'resume' },
    carteChiffre('Valeur totale (dernières valeurs)', euros(fiches.reduce((s, p) => s + (p.dernier ? p.dernier.valeur : 0), 0)), 'fonce'),
    carteChiffre('Versé en ' + av.annee + ' (net)', euros(fiches.reduce((s, p) => s + p.verse, 0))),
    carteChiffre('Frais en ' + av.annee, euros(fiches.reduce((s, p) => s + p.frais, 0))),
    carteChiffre('Gain en ' + av.annee, gains.length ? eurosSigne(gains.reduce((s, p) => s + p.gain, 0)) : '—', 'bleu'));

  // Grille : une ligne par placement, une colonne par mois
  const enteteGrille = el('div', { class: 'grille-ligne pl-ligne grille-entete' },
    el('span', { text: 'Placement' }),
    ...mois.map((m, i) => el('span', { class: 'grille-mois pl-mois' + (m === moisCourant ? ' courant' : ''), text: MOIS_COURTS[i] })));
  const lignes = fiches.map((p) => el('button', {
    type: 'button', class: 'grille-ligne pl-ligne pl-rangee', 'aria-pressed': String(p.id === choisi.id),
    onclick: () => { av.placement = p.id; dessinerAvoirs(); }
  },
    el('span', { class: 'grille-nom', text: p.nom }),
    ...mois.map((m) => {
      const v = p.vals.find((x) => x.mois === m);
      const bouge = p.siens.some((x) => x.date >= m && x.date < ajouterMois(m, 1));
      return el('span', { class: 'chiffre rent-case' + (v ? '' : ' vide-total') }, v ? eurosRonds(v.valeur) : '—',
        bouge ? el('span', { class: 'point-special', role: 'img', 'aria-label': 'versement ou retrait ce mois-là' }) : null);
    })));
  // Total d'un mois : seulement si tous les placements ont leur valeur (sinon il serait faux)
  const actifs = fiches.filter((p) => p.actif);
  const totaux = el('div', { class: 'grille-ligne pl-ligne rent-foyer' },
    el('span', { class: 'grille-nom', text: 'Total' }),
    ...mois.map((m) => {
      const vs = actifs.map((p) => p.vals.find((x) => x.mois === m));
      return el('span', { class: 'chiffre rent-case', text: vs.every(Boolean) ? eurosRonds(vs.reduce((s, v) => s + v.valeur, 0)) : '—' });
    }));
  const grille = el('section', { class: 'carte grille-cadre pl-grille-cadre' },
    el('div', { class: 'grille pl-grille' }, enteteGrille, ...lignes, totaux),
    el('p', { class: 'aide pl-legende' }, el('span', { class: 'point-special legende-point' }),
      ' versement ou retrait ce mois-là · euros arrondis · « — » : pas encore tapée'));

  // Détail du placement choisi
  const d = choisi.dernier;
  const detail = el('section', { class: 'carte pl-detail' },
    el('div', { class: 'pl-detail-haut' },
      el('h2', { text: choisi.nom }),
      el('div', { class: 'chiffre pl-valeur', text: d ? euros(d.valeur) : '—' }),
      el('div', { class: 'aide', text: d ? 'valeur ' + deMois(d.mois) + ' · frais du mois ' + euros(d.frais) : 'aucune valeur en ' + av.annee })),
    el('div', { class: 'pl-detail-chiffres' },
      el('div', {}, el('div', { class: 'aide', text: 'Versé en ' + av.annee + ' (net)' }), el('strong', { class: 'chiffre', text: euros(choisi.verse) })),
      el('div', {}, el('div', { class: 'aide', text: 'Gain en ' + av.annee }),
        el('strong', { class: 'chiffre plus-texte', text: choisi.gain === null ? '—' : eurosSigne(choisi.gain) }))),
    el('div', { class: 'pour-haut pl-mvt-haut' },
      el('h3', { text: 'Versements et retraits' }),
      el('button', { type: 'button', class: 'bouton-principal petit', onclick: () => feuilleNouveauMouvement(choisi) }, '+ Mouvement')),
    el('div', { class: 'pl-mouvements' },
      choisi.siens.length === 0 ? el('p', { class: 'aide', text: 'Aucun mouvement en ' + av.annee + '.' }) : null,
      ...[...choisi.siens].reverse().map((m) => el('button', { type: 'button', class: 'visa-ligne', onclick: () => feuilleMouvement(choisi, m) },
        el('span', { class: 'aide chiffre visa-date', text: jourCourt(m.date) }),
        el('span', { class: 'visa-texte' }, el('span', { text: m.note || (m.montant > 0 ? 'Versement' : 'Retrait') }),
          el('span', { class: 'aide', text: m.operation_id ? 'lié à un compte' : 'déjà compté' })),
        el('span', { class: 'chiffre ticket-montant' + (m.montant > 0 ? ' plus' : ''), text: eurosSigne(m.montant) })))),
    el('p', { class: 'aide pl-bas', text: 'Les placements ne comptent pas dans l\'argent libre.' }));

  remplir(c, entete, resume, el('div', { class: 'pl-zone' }, grille, detail));
}

// ---------- Valeurs du mois : tous les placements d'un coup ----------

async function feuilleValeurs(placements) {
  const moisCourant = moisDe(aujourdhui());
  const premier = (Number(moisCourant.slice(0, 4)) - 1) + '-01-01'; // depuis janvier de l'année d'avant (pour compléter)
  const options = [];
  for (let m = moisCourant; m >= premier; m = ajouterMois(m, -1)) options.push([m, nomMois(m)]);
  // Toutes les valeurs utiles (jusqu'à un an avant le premier mois proposé, pour « le mois d'avant »)
  const valeurs = await demander(client.from('placements_valeurs').select('placement_id, mois, valeur, frais')
    .gte('mois', ajouterMois(premier, -12)).lte('mois', moisCourant).order('mois'));
  if (valeurs === null) return;
  const actifs = placements.filter((p) => p.actif);
  const choixMois = menu('val-mois', options, moisCourant);
  const corps = el('div', { class: 'verif-table' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  let lignes = [];

  function dessiner() {
    const m = choixMois.value;
    lignes = actifs.map((p) => {
      const ici = valeurs.find((v) => v.placement_id === p.id && v.mois === m);
      const avant = valeurs.filter((v) => v.placement_id === p.id && v.mois < m).pop();
      const saisie = el('input', { id: 'val-' + p.id, inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: 'à taper',
        value: ici ? montantPourChamp(ici.valeur) : '' });
      const frais = el('input', { inputmode: 'decimal', autocomplete: 'off', class: 'a-droite', placeholder: 'frais',
        'aria-label': 'Frais, ' + p.nom, value: ici && ici.frais ? montantPourChamp(ici.frais) : '' });
      const ecart = el('span', { class: 'chiffre verif-ecart aide', text: '—' });
      const majEcart = () => {
        const v = lireMontant(saisie.value);
        if (saisie.value.trim() === '' || v === null || !avant) { ecart.textContent = '—'; ecart.className = 'chiffre verif-ecart aide'; return; }
        const d = v - avant.valeur;
        ecart.textContent = eurosSigne(d);
        ecart.className = 'chiffre verif-ecart ' + (d >= 0 ? 'juste' : 'ecart');
      };
      saisie.addEventListener('input', majEcart);
      majEcart();
      return { p, saisie, frais, el: el('div', { class: 'verif-ligne pl-val-ligne' },
        el('label', { for: 'val-' + p.id, class: 'verif-nom', text: p.nom }),
        el('span', { class: 'chiffre a-droite verif-calcule', text: avant ? euros(avant.valeur) : '—' }),
        saisie, frais, ecart) };
    });
    remplir(corps,
      el('div', { class: 'verif-ligne pl-val-ligne verif-titres' },
        el('span', { text: 'Placement' }), el('span', { class: 'a-droite', text: 'Mois d\'avant' }),
        el('span', { class: 'a-droite', text: 'Valeur' }), el('span', { class: 'a-droite', text: 'Frais' }), el('span', { class: 'a-droite', text: 'Écart' })),
      ...lignes.map((l) => l.el));
  }
  choixMois.addEventListener('change', dessiner);
  dessiner();

  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Une fois par mois : la valeur lue sur chaque relevé, et les frais du mois s\'il y en a. Une case vide n\'est pas enregistrée (et efface une valeur déjà tapée).' }),
    ...champ('val-mois', 'Mois', choixMois),
    el('section', { class: 'carte' }, corps),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.textContent = '';
    const envoi = [];
    for (const l of lignes) {
      const vide = l.saisie.value.trim() === '';
      const v = vide ? null : lireMontant(l.saisie.value);
      if (!vide && v === null) { erreur.textContent = l.p.nom + ' : valeur invalide (ex. 12790 ou 12790,50).'; return; }
      const f = l.frais.value.trim() === '' ? 0 : lireMontant(l.frais.value);
      if (f === null) { erreur.textContent = l.p.nom + ' : frais invalides (ex. 4,20).'; return; }
      envoi.push({ id: l.p.id, valeur: v, frais: f });
    }
    ecrireAvoirs(client.rpc('enregistrer_valeurs_placements', { p_mois: choixMois.value, p_valeurs: envoi }),
      'Valeurs ' + deMois(choixMois.value) + ' enregistrées');
  });
  ouvrirFeuille('Valeurs des placements', formulaire);
}

// ---------- Versement ou retrait ----------

async function feuilleNouveauMouvement(p) {
  const comptes = await demander(client.from('comptes').select('id, nom, type, actif').eq('actif', true).order('ordre').order('id'));
  if (comptes === null) return;
  let sens = 1;
  const segments = el('div', { class: 'segments', role: 'group', 'aria-label': 'Sens' });
  const etiquette = el('label', { for: 'mvt-compte', text: 'D\'où vient l\'argent ?' });
  const compte = menu('mvt-compte', [['', 'Déjà compté (Fixes ou ailleurs)'],
    ...[...comptes.filter((x) => x.type === 'banque'), ...comptes.filter((x) => x.type !== 'banque')].map((x) => [String(x.id), x.nom])], '');
  const aide = el('p', { class: 'aide' });
  const dessinerSens = () => {
    remplir(segments,
      el('button', { type: 'button', 'aria-pressed': String(sens > 0), onclick: () => { sens = 1; dessinerSens(); } }, 'Versement'),
      el('button', { type: 'button', 'aria-pressed': String(sens < 0), onclick: () => { sens = -1; dessinerSens(); } }, 'Retrait'));
    etiquette.textContent = sens > 0 ? 'D\'où vient l\'argent ?' : 'Où arrive l\'argent ?';
    aide.textContent = sens > 0
      ? '« Déjà compté » si ce versement est déjà payé par les Fixes (ex. Delta Lloyd) : rien ne sort une deuxième fois d\'un compte.'
      : 'Choisis le compte où l\'argent arrive : il y est ajouté en même temps.';
  };
  dessinerSens();
  const champMontant = el('input', { id: 'mvt-montant', inputmode: 'decimal', autocomplete: 'off' });
  const champDate = el('input', { id: 'mvt-date', type: 'date', value: aujourdhui() });
  const champNote = el('input', { id: 'mvt-note', autocomplete: 'off', maxlength: '200', placeholder: 'ex. versement mensuel' });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    segments, ...champ('mvt-montant', 'Montant (€)', champMontant), ...champ('mvt-date', 'Date', champDate),
    etiquette, compte, aide, ...champ('mvt-note', 'Note (facultatif)', champNote),
    erreur, el('button', { type: 'submit', class: 'bouton-principal' }, 'Enregistrer'));
  formulaire.addEventListener('submit', (e) => {
    e.preventDefault();
    const m = lireMontant(champMontant.value);
    if (!m) { erreur.textContent = 'Montant invalide (ex. 100 ou 100,50).'; return; }
    if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
    ecrireAvoirs(client.rpc('ajouter_mouvement_placement', {
      p_placement_id: p.id, p_date: champDate.value, p_montant: sens * m,
      p_compte_id: compte.value ? Number(compte.value) : null, p_note: champNote.value.trim() || null
    }), p.nom + ' : ' + (sens > 0 ? 'versement' : 'retrait') + ' enregistré');
  });
  ouvrirFeuille(p.nom + ' · nouveau mouvement', formulaire);
}

// Un mouvement se supprime (avec sa ligne sur le compte), puis se refait
function feuilleMouvement(p, m) {
  let confirme = false;
  const bouton = el('button', { type: 'button', class: 'bouton-danger', onclick: () => {
    if (!confirme) { confirme = true; bouton.textContent = 'Toucher encore pour supprimer'; return; }
    ecrireAvoirs(client.rpc('supprimer_mouvement_placement', { p_id: m.id }), 'Mouvement supprimé');
  } }, 'Supprimer');
  ouvrirFeuille(p.nom,
    el('section', { class: 'carte formulaire' },
      el('p', { style: 'margin:0', text: (m.montant > 0 ? 'Versement de ' : 'Retrait de ') + euros(Math.abs(m.montant)) + ' le ' + jourCourt(m.date) + (m.note ? ' · ' + m.note : '') }),
      el('p', { class: 'aide', text: m.operation_id
        ? 'Lié à un compte : la ligne sur le compte sera supprimée aussi.'
        : 'Déjà compté : aucun compte ne bouge.' }),
      el('p', { class: 'aide', text: 'Pour le corriger : supprime-le, puis refais-le.' })),
    bouton);
}
