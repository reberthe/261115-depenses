// Outils communs à tous les onglets

const client = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_CLE_PUBLIQUE);

// Chaque onglet s'inscrit ici : ONGLETS.fixes = { afficher(conteneur) { … } }
const ONGLETS = {};

// ---------- Montants (toujours en centimes dans la base) ----------

// Format des nombres : point des milliers, virgule décimale ("1.234,56 €"), comme Régine l'écrit
const FORMAT_NOMBRE = 'de-DE';

// 1240 → "12,40 €"
function euros(centimes) {
  return (centimes / 100).toLocaleString(FORMAT_NOMBRE, { style: 'currency', currency: 'EUR' });
}

// Nettoie un nombre tapé : enlève les espaces et les points des milliers, met un point décimal.
// "1.234,56" → "1234.56" ; "1234,5" → "1234.5" ; "12.40" → "12.40" ; "1.234" → "1234" ; sinon null.
// Un point suivi d'exactement 3 chiffres (et rien après) est un point des milliers.
function nombreTape(texte) {
  const propre = String(texte).trim().replace(/[\s\u00a0\u202f]/g, '');
  const morceaux = propre.split(',');
  if (morceaux.length > 2) return null;
  let entier = morceaux[0];
  const decimales = morceaux.length === 2 ? morceaux[1] : null;
  if (decimales !== null || /^\d{1,3}(\.\d{3})+$/.test(entier)) {
    if (!/^\d{1,3}(\.\d{3})*$/.test(entier) && !/^\d+$/.test(entier)) return null; // points mal placés
    entier = entier.replace(/\./g, '');
  }
  if (decimales !== null && !/^\d+$/.test(decimales)) return null;
  return decimales !== null ? entier + '.' + decimales : entier;
}

// "12,40", "12.40", "1.234,56" ou "1 234,5" → centimes (1240, 123456, 123450) ; sinon null (2 décimales au plus)
function lireMontant(texte) {
  const propre = nombreTape(texte);
  if (propre === null || !/^\d{1,9}(\.\d{1,2})?$/.test(propre)) return null;
  return Math.round(parseFloat(propre) * 100);
}

// Comme lireMontant, mais accepte un signe moins devant ("-12,40" → -1240) : soldes de banque, départs
function lireMontantSigne(texte) {
  const propre = String(texte).trim();
  const negatif = /^[-−]/.test(propre);
  const m = lireMontant(negatif ? propre.slice(1) : propre);
  return m === null ? null : (negatif ? -m : m);
}

// 1240 → "12,40" (pour remplir un champ)
function montantPourChamp(centimes) {
  return (centimes / 100).toLocaleString(FORMAT_NOMBRE, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
}

// ---------- Dates (date du jour à Bruxelles, au format "AAAA-MM-JJ") ----------

function aujourdhui() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(new Date());
}

// "2026-11-15" → "2026-11-01"
function moisDe(date) {
  return date.slice(0, 8) + '01';
}

// ("2026-11-01", 2) → "2027-01-01"
function ajouterMois(mois, n) {
  const annee = Number(mois.slice(0, 4));
  const m = Number(mois.slice(5, 7)) - 1 + n;
  const a = annee + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12 + 1;
  return a + '-' + String(mm).padStart(2, '0') + '-01';
}

// "2026-11-01" → "Novembre 2026"
function nomMois(mois, avecAnnee = true) {
  const d = new Date(Date.UTC(Number(mois.slice(0, 4)), Number(mois.slice(5, 7)) - 1, 1));
  const options = avecAnnee ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { month: 'long', timeZone: 'UTC' };
  const texte = d.toLocaleDateString('fr-BE', options);
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

// 10 → "octobre" ; avec court = true → "oct."
function nomDuMois(numero, court = false) {
  const d = new Date(Date.UTC(2000, numero - 1, 1));
  return d.toLocaleDateString('fr-BE', { month: court ? 'short' : 'long', timeZone: 'UTC' });
}

// "2026-11-15" → "15/11"
function jourCourt(date) {
  return date.slice(8, 10) + '/' + date.slice(5, 7);
}

// ---------- Construction de l'écran (jamais de innerHTML avec des données) ----------

// el('button', { class: 'x', text: 'OK', onclick: f }, enfant1, enfant2…)
function el(balise, attributs = {}, ...enfants) {
  const e = document.createElement(balise);
  for (const [cle, valeur] of Object.entries(attributs)) {
    if (valeur === null || valeur === undefined || valeur === false) continue;
    if (cle === 'text') e.textContent = valeur;
    else if (cle === 'class') e.className = valeur;
    else if (cle.startsWith('on')) e.addEventListener(cle.slice(2), valeur);
    else if (cle === 'style') e.style.cssText = valeur;
    else e.setAttribute(cle, valeur === true ? '' : valeur);
  }
  for (const enfant of enfants) {
    if (enfant === null || enfant === undefined || enfant === false) continue;
    e.append(enfant instanceof Node ? enfant : document.createTextNode(String(enfant)));
  }
  return e;
}

// Remplace le contenu d'un élément, en ignorant les morceaux absents (null)
// (replaceChildren seul écrirait le mot « null » à l'écran)
function remplir(e, ...enfants) {
  e.replaceChildren(...enfants.filter((x) => x !== null && x !== undefined && x !== false));
}

// Icônes (dessins fixes, aucune donnée dedans)
const DESSINS = {
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  gauche: '<path d="M15 6l-6 6 6 6"/>',
  droite: '<path d="M9 6l6 6-6 6"/>',
  coche: '<path d="M5 12l5 5 9-10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  points: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
};
function icone(nom, taille = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', taille);
  svg.setAttribute('height', taille);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = DESSINS[nom];
  return svg;
}

// En-tête d'un onglet : titre, éléments à gauche et à droite, et le bouton Réglages
function enTete(titre, aGauche = [], aDroite = []) {
  return el('div', { class: 'entete' },
    el('h1', { text: titre }),
    el('div', { class: 'entete-controles' }, ...aGauche),
    el('div', { class: 'entete-droite' }, ...aDroite,
      el('button', { type: 'button', class: 'bouton-icone', 'aria-label': 'Réglages', onclick: ouvrirReglages }, icone('reglages')))
  );
}

// Étiquette + champ de formulaire
function champ(id, etiquette, controle) {
  return [el('label', { for: id, text: etiquette }), controle];
}

// ---------- Messages et feuilles ----------

let minuteurMessage = null;
function afficherMessage(texte, estErreur = false) {
  const m = document.getElementById('message');
  m.textContent = texte;
  m.classList.toggle('erreur-message', estErreur);
  m.hidden = false;
  clearTimeout(minuteurMessage);
  minuteurMessage = setTimeout(() => { m.hidden = true; }, estErreur ? 6000 : 3000);
}

// Ouvre une feuille par-dessus l'écran avec un titre et un contenu
function ouvrirFeuille(titre, ...contenu) {
  document.getElementById('feuille-titre').textContent = titre;
  const corps = document.getElementById('feuille-corps');
  remplir(corps, ...contenu);
  document.getElementById('feuille').hidden = false;
}
function fermerFeuille() {
  document.getElementById('feuille').hidden = true;
  remplir(document.getElementById('feuille-corps'));
}

// Transforme une erreur Supabase en phrase lisible
function texteErreur(erreur) {
  if (!navigator.onLine) return 'Pas de connexion internet.';
  const m = (erreur && erreur.message) || String(erreur);
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Supabase ne répond pas. Réessaie dans un moment.';
  if (/row-level security|permission denied/i.test(m)) return 'Ce compte n\'a pas le droit de faire ça.';
  if (/duplicate key|unique constraint/i.test(m)) return 'Ce nom (ou cette ligne) existe déjà.';
  if (/foreign key/i.test(m)) return 'Impossible : des lignes y sont encore liées.';
  return m;
}

// Lit toutes les lignes par paquets de 1 000 (la limite de Supabase par demande).
// "construire" fabrique la requête, avec un ordre stable (sinon des lignes peuvent sauter d'un paquet à l'autre).
async function demanderTout(construire) {
  let tout = [];
  for (let debut = 0; ; debut += 1000) {
    const paquet = await demander(construire().range(debut, debut + 999));
    if (paquet === null) return null;
    tout = tout.concat(paquet);
    if (paquet.length < 1000) return tout;
  }
}

// Écriture dont on veut seulement savoir si elle a réussi (fonction de la base, ajout, modification, suppression) :
// true si réussi, sinon message et false. (demander() ne convient pas : une réussite sans résultat y renvoie null.)
async function reussir(requete) {
  try {
    const { error } = await requete;
    if (error) throw error;
    return true;
  } catch (e) {
    console.error(e);
    afficherMessage(texteErreur(e), true);
    return false;
  }
}
function lancer(fonction, parametres) {
  return reussir(client.rpc(fonction, parametres));
}

// Lance une requête Supabase ; en cas d'erreur, affiche un message et renvoie null
async function demander(requete) {
  try {
    const { data, error } = await requete;
    if (error) throw error;
    return data;
  } catch (e) {
    console.error(e);
    afficherMessage(texteErreur(e), true);
    return null;
  }
}
