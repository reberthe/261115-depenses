// Onglet Fixes : modifier une charge (bouton ⋯), corriger un paiement, + Charge, arrêter une charge.
// Toutes les modifications passent par des fonctions de la base (tout ou rien, script sql/07).

// Listes pour les menus (gardées jusqu'à la prochaine modification)
async function listesFixes() {
  if (fixes.listes) return fixes.listes;
  const [comptes, cartes, charges] = await Promise.all([
    demander(client.from('comptes').select('id, nom').in('type', ['banque', 'poche']).order('id')),
    demander(client.from('cartes').select('id, nom').order('id')),
    demander(client.from('charges').select('groupe, ordre').order('ordre'))
  ]);
  if (!comptes || !cartes || !charges) return null;
  fixes.listes = { comptes, cartes, groupes: [...new Set(charges.map((c) => c.groupe))] };
  return fixes.listes;
}

// ---------- Petits outils de formulaire ----------

// options : [[valeur, texte], …]
function menu(id, options, valeur) {
  const s = el('select', { id });
  options.forEach(([v, t]) => s.append(el('option', { value: v, text: t })));
  if (valeur !== undefined && valeur !== null && options.some(([v]) => v === String(valeur))) s.value = String(valeur);
  return s;
}

// Les mois qu'on peut choisir : à partir de "debut", 14 mois, dans les limites de l'appli
function optionsMois(debut) {
  const liste = [];
  for (let i = 0; i < 14; i++) {
    const m = ajouterMois(debut, i);
    if (moisPermis(m)) liste.push([m, nomMois(m)]);
  }
  return liste;
}

// Échéance : type, jour (prélèvement), mois (annuelle)
function blocEcheance(prefixe, charge) {
  const type = menu(prefixe + '-type', [['jour', 'Prélevé chaque mois'], ['mois', 'Une fois par an (mis de côté)'], ['libre', 'Quand il faut (mis de côté)']], charge.echeance_type);
  const jour = el('input', { id: prefixe + '-jour', inputmode: 'numeric', autocomplete: 'off', placeholder: 'facultatif', value: charge.echeance_jour || '' });
  const mois = menu(prefixe + '-mois', Array.from({ length: 12 }, (_, i) => [String(i + 1), nomDuMois(i + 1)]), charge.echeance_mois);
  const zoneJour = el('div', { class: 'formulaire' }, ...champ(prefixe + '-jour', 'Jour du prélèvement', jour));
  const zoneMois = el('div', { class: 'formulaire' }, ...champ(prefixe + '-mois', 'Mois où on paie', mois));
  const montrer = () => { zoneJour.hidden = type.value !== 'jour'; zoneMois.hidden = type.value !== 'mois'; };
  type.addEventListener('change', montrer);
  montrer();
  return {
    elements: [...champ(prefixe + '-type', 'Échéance', type), zoneJour, zoneMois],
    // Renvoie { type, jour, mois } ou un texte d'erreur
    lire() {
      let j = null;
      if (type.value === 'jour' && jour.value.trim() !== '') {
        j = Number(jour.value.trim());
        if (!Number.isInteger(j) || j < 1 || j > 31) return 'Jour invalide (de 1 à 31, ou vide).';
      }
      return { type: type.value, jour: j, mois: type.value === 'mois' ? Number(mois.value) : null };
    }
  };
}

// Payé par : un compte ou une carte
function menuPayePar(id, listes, charge) {
  const options = [...listes.comptes.map((c) => ['compte:' + c.id, c.nom]),
                   ...listes.cartes.map((c) => ['carte:' + c.id, 'Carte ' + c.nom])];
  const valeur = charge.carte_id ? 'carte:' + charge.carte_id : charge.compte_id ? 'compte:' + charge.compte_id : null;
  return menu(id, options, valeur);
}
function lirePayePar(valeur) {
  const [sorte, id] = valeur.split(':');
  return { compte: sorte === 'compte' ? Number(id) : null, carte: sorte === 'carte' ? Number(id) : null };
}

function lireNom(champNom) {
  const nom = champNom.value.trim();
  return nom.length >= 1 && nom.length <= 60 ? nom : null;
}

// Lance une fonction de la base ; si tout va bien : ferme la feuille, message, redessine
async function action(fonction, parametres, message) {
  if (fixes.occupe) return false; // évite le double toucher
  fixes.occupe = true;
  try {
    if (!await lancer(fonction, parametres)) return false; // l'erreur est affichée, la feuille reste ouverte
    fermerFeuille();
    afficherMessage(message);
    fixes.listes = null;
    await dessinerFixes();
    return true;
  } finally {
    fixes.occupe = false;
  }
}

// ---------- Feuille ⋯ : modifier une charge ----------

async function feuilleModifier(l) {
  const listes = await listesFixes();
  if (!listes) return;
  ouvrirFeuille(l.nom,
    l.etat === 'paye' ? sectionCorriger(l) : sectionMontant(l),
    sectionCharge(l, listes),
    sectionPlusieurs(l),
    sectionArreter(l));
}

// « Payée en plusieurs fois » : toucher la charge ouvre alors « Payer une partie » (script 15)
function sectionPlusieurs(l) {
  const caseACocher = el('input', { type: 'checkbox', id: 'mod-plusieurs', checked: fixes.plusieurs.has(l.charge_id) });
  caseACocher.addEventListener('change', async () => {
    caseACocher.disabled = true;
    const ok = await reussir(client.from('charges').update({ en_plusieurs_fois: caseACocher.checked }).eq('id', l.charge_id));
    caseACocher.disabled = false;
    if (!ok) { caseACocher.checked = !caseACocher.checked; return; }
    afficherMessage(l.nom + (caseACocher.checked ? ' : payée en plusieurs fois' : ' : payée en une fois'));
    dessinerFixes();
  });
  return el('section', { class: 'carte formulaire' },
    el('label', { class: 'case-a-cocher' }, caseACocher, 'Payée en plusieurs fois'),
    el('p', { class: 'aide', text: 'Toucher la charge permet alors de payer une partie (ex. 70 € sur 420 €) et montre ce qui reste. '
      + 'Jamais payée toute seule le jour du prélèvement.' }));
}

// Montant du mois : ce mois seulement, ou à partir de ce mois
function sectionMontant(l) {
  const champMontant = el('input', { id: 'mod-montant', inputmode: 'decimal', autocomplete: 'off', value: montantPourChamp(l.montant) });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const lire = () => {
    const m = lireMontant(champMontant.value);
    erreur.textContent = m === null ? 'Montant invalide (ex. 130 ou 130,50).' : '';
    return m;
  };
  const base = { p_charge_id: l.charge_id, p_mois: l.mois };
  const quand = nomMois(l.mois).toLowerCase();
  return el('section', { class: 'carte formulaire' },
    el('h3', { text: 'Montant · ' + nomMois(l.mois) }),
    ...champ('mod-montant', 'Montant (€)', champMontant),
    l.mois < moisDe(aujourdhui()) ? el('p', { class: 'aide', text: 'Mois passé : la réserve sera recalculée.' }) : null,
    el('div', { class: 'boutons' },
      el('button', { type: 'button', class: 'bouton-secondaire', onclick: () => {
        const m = lire();
        if (m !== null) action('changer_mois', { ...base, p_montant: m }, l.nom + ' : ' + euros(m) + ' en ' + quand + ' seulement');
      } }, 'Ce mois seulement'),
      el('button', { type: 'button', class: 'bouton-principal', onclick: () => {
        const m = lire();
        if (m !== null) action('changer_prevu', { ...base, p_montant: m }, l.nom + ' : ' + euros(m) + ' à partir de ' + quand);
      } }, 'À partir de ce mois')),
    // Une case « ce mois seulement » existe : on peut revenir au prévu
    l.charge_mois_id ? el('button', { type: 'button', class: 'bouton-texte', onclick: () =>
      action('changer_mois', { ...base, p_montant: null }, l.nom + ' : revenu au montant prévu') }, 'Revenir au montant prévu') : null,
    erreur);
}

// Mois déjà payé : corriger le montant ou la date
function sectionCorriger(l) {
  const champMontant = el('input', { id: 'cor-montant', inputmode: 'decimal', autocomplete: 'off', value: montantPourChamp(l.montant) });
  const champDate = el('input', { id: 'cor-date', type: 'date', value: l.date_paiement });
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  return el('section', { class: 'carte formulaire' },
    el('h3', { text: 'Paiement · ' + nomMois(l.mois) }),
    ...champ('cor-montant', 'Montant payé (€)', champMontant),
    ...champ('cor-date', 'Date du paiement', champDate),
    el('p', { class: 'aide', text: 'Pour annuler le paiement : touche deux fois la ligne.' }),
    el('button', { type: 'button', class: 'bouton-principal', onclick: () => {
      const m = lireMontant(champMontant.value);
      if (!m) { erreur.textContent = 'Montant invalide (ex. 130 ou 130,50).'; return; }
      if (!champDate.value) { erreur.textContent = 'Choisis une date.'; return; }
      action('corriger_paiement', { p_charge_id: l.charge_id, p_mois: l.mois, p_montant: m, p_date: champDate.value },
        l.nom + ' : paiement corrigé');
    } }, 'Corriger le paiement'),
    erreur);
}

// La charge elle-même : nom, groupe, échéance, compte ou carte
function sectionCharge(l, listes) {
  const champNom = el('input', { id: 'mod-nom', autocomplete: 'off', maxlength: '60', value: l.nom });
  const groupe = menu('mod-groupe', listes.groupes.map((g) => [g, g]), l.groupe);
  const echeance = blocEcheance('mod', l);
  const payePar = menuPayePar('mod-paye', listes, l);
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  return el('section', { class: 'carte formulaire' },
    el('h3', { text: 'La charge' }),
    ...champ('mod-nom', 'Nom', champNom),
    ...champ('mod-groupe', 'Groupe', groupe),
    ...echeance.elements,
    ...champ('mod-paye', 'Payé par', payePar),
    el('p', { class: 'aide', text: 'Les paiements déjà faits gardent leur compte ou leur carte.' }),
    el('button', { type: 'button', class: 'bouton-principal', onclick: () => {
      const nom = lireNom(champNom);
      if (!nom) { erreur.textContent = 'Nom obligatoire (60 caractères maximum).'; return; }
      const e = echeance.lire();
      if (typeof e === 'string') { erreur.textContent = e; return; }
      const p = lirePayePar(payePar.value);
      action('modifier_charge', {
        p_charge_id: l.charge_id, p_nom: nom, p_groupe: groupe.value, p_type: e.type, p_jour: e.jour, p_mois: e.mois,
        p_compte_id: p.compte, p_carte_id: p.carte
      }, nom + ' : enregistré');
    } }, 'Enregistrer'),
    erreur);
}

// Arrêter : plus de charge à partir d'un mois (deux touchers)
function sectionArreter(l) {
  const debut = l.etat === 'paye' ? ajouterMois(l.mois, 1) : l.mois;
  const fin = menu('arr-mois', optionsMois(debut), debut);
  const bouton = el('button', { type: 'button', class: 'bouton-danger' }, 'Arrêter cette charge');
  let confirme = false;
  bouton.addEventListener('click', () => {
    if (!confirme) { confirme = true; bouton.textContent = 'Toucher encore pour confirmer'; return; }
    action('arreter_charge', { p_charge_id: l.charge_id, p_fin: fin.value },
      l.nom + ' : arrêtée à partir de ' + nomMois(fin.value).toLowerCase());
  });
  return el('section', { class: 'carte formulaire' },
    el('h3', { text: 'Arrêter' }),
    ...champ('arr-mois', 'Plus de charge à partir de', fin),
    el('p', { class: 'aide', text: 'Les mois d\'avant restent dans l\'historique et dans la réserve.' }),
    bouton);
}

// ---------- + Charge ----------

async function feuilleNouvelle(groupe) {
  const listes = await listesFixes();
  if (!listes) return;
  const champNom = el('input', { id: 'nouv-nom', autocomplete: 'off', maxlength: '60' });
  const champMontant = el('input', { id: 'nouv-montant', inputmode: 'decimal', autocomplete: 'off', placeholder: 'par mois' });
  const echeance = blocEcheance('nouv', { echeance_type: 'jour' });
  const payePar = menuPayePar('nouv-paye', listes, { compte_id: listes.comptes[0] && listes.comptes[0].id });
  const debut = menu('nouv-debut', optionsMois(fixes.mois), fixes.mois);
  const erreur = el('p', { class: 'erreur', role: 'alert' });
  const formulaire = el('form', { class: 'formulaire' },
    el('p', { class: 'aide', text: 'Groupe : ' + groupe }),
    ...champ('nouv-nom', 'Nom', champNom),
    ...champ('nouv-montant', 'Montant prévu par mois (€)', champMontant),
    ...echeance.elements,
    ...champ('nouv-paye', 'Payé par', payePar),
    ...champ('nouv-debut', 'À partir de', debut),
    erreur,
    el('button', { type: 'submit', class: 'bouton-principal' }, 'Ajouter la charge'));
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    const nom = lireNom(champNom);
    if (!nom) { erreur.textContent = 'Nom obligatoire (60 caractères maximum).'; return; }
    const montant = lireMontant(champMontant.value);
    if (montant === null) { erreur.textContent = 'Montant invalide (ex. 130 ou 130,50).'; return; }
    const e = echeance.lire();
    if (typeof e === 'string') { erreur.textContent = e; return; }
    const p = lirePayePar(payePar.value);
    action('creer_charge', {
      p_nom: nom, p_groupe: groupe, p_type: e.type, p_jour: e.jour, p_mois: e.mois,
      p_compte_id: p.compte, p_carte_id: p.carte, p_montant: montant, p_a_partir_de: debut.value
    }, nom + ' : charge ajoutée');
  });
  ouvrirFeuille('Nouvelle charge', formulaire);
}
