// Compte (facultatif) : connexion avec Google. Une fois connecté, les conversations sont enregistrées
// sur le serveur (comptes.py) et non dans ce navigateur. app.js garde la liste affichée.
import { SERVEUR } from "./adresse.js";

const $ = (id) => document.getElementById(id);
const AJOUTER = "riskact.ajouter"; // case cochée avant de partir chez Google
const RATEES = "riskact.ratees";   // conversations pas encore enregistrées quand la connexion a expiré
const NOTE_LOCALE = "Les conversations restent dans ce navigateur.";
const NOTE_COMPTE = "Conversations enregistrées dans votre compte.";

let page = null;        // donné par app.js : { locales, viderLocales, afficher }
let actif = false;
const attente = new Map(); // conversations modifiées, à enregistrer
const ratees = new Set();  // enregistrement échoué : on réessaie au retour d'internet ou à la reconnexion

const appeler = (chemin, options = {}) => fetch(`${SERVEUR}api/compte${chemin}`, { credentials: "include", ...options });
const note = (texte) => { $("note").textContent = texte; };

async function envoyer(conv, options = {}) {
  const r = await appeler(`/conversations/${conv.id}`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ titre: conv.titre, messages: conv.messages }), ...options,
  });
  if (!r.ok) throw Object.assign(new Error(), { statut: r.status });
}
async function vider(conv) {
  attente.delete(conv);
  try { await envoyer(conv); ratees.delete(conv); if (actif && !ratees.size) note(NOTE_COMPTE); }
  catch (e) { if (actif) { ratees.add(conv); probleme(e.statut); } }
}
function probleme(statut) {
  note(statut === 401 ? "Vous n'êtes plus connecté. Reconnectez-vous pour enregistrer la suite."
    : statut === 413 ? "Cette conversation est trop longue pour être enregistrée."
    : "La dernière modification n'a pas été enregistrée. Vérifiez votre connexion internet.");
  if (statut === 401) $("connexion").hidden = false;
}

// La même fenêtre sert à créer un compte et à se connecter : chez Google, c'est la même étape.
const FENETRES = {
  inscription: {
    titre: "Créer un compte",
    intro: "Vos conversations y seront enregistrées. Vous pourrez les rouvrir sur un autre appareil.",
    google: "S'inscrire avec Google", question: "Déjà un compte ?", autre: "Se connecter", precision: "",
  },
  connexion: {
    titre: "Se connecter", intro: "Retrouvez les conversations enregistrées dans votre compte.",
    google: "Se connecter avec Google", question: "Pas encore de compte ?", autre: "Créer un compte",
    precision: "Si vous n'avez pas encore de compte, il sera créé. ",
  },
};
function ouvrirFenetre(mode) {
  const f = FENETRES[mode];
  $("titre-connexion").textContent = f.titre;
  $("intro-connexion").textContent = f.intro;
  $("google-texte").textContent = f.google;
  $("autre-question").textContent = f.question;
  $("autre").textContent = f.autre;
  $("precision").textContent = f.precision;
  $("autre").onclick = () => ouvrirFenetre(mode === "connexion" ? "inscription" : "connexion");
  if ($("fenetre").open) return;
  const n = page.locales().length;
  $("ajouter-ligne").hidden = !n;
  $("ajouter").checked = false;
  $("ajouter-texte").textContent = n > 1 ? `Ajouter aussi les ${n} conversations de ce navigateur` : "Ajouter aussi la conversation de ce navigateur";
  $("fenetre").showModal();
}

function montrer(qui) {
  actif = Boolean(qui);
  $("connexion").hidden = $("inscription").hidden = actif;
  $("moi").hidden = !actif;
  ouvrirOptions(false);
  note(actif ? NOTE_COMPTE : NOTE_LOCALE);
  if (!qui) return;
  $("initiale").textContent = [...qui.nom][0].toUpperCase();
  $("nom").textContent = qui.nom;
  $("email").textContent = qui.email;
}
function ouvrirOptions(ouvert) {
  $("options").hidden = !ouvert;
  $("moi").setAttribute("aria-expanded", ouvert);
}

async function recuperer() {
  let ajoutees = true;
  const avant = JSON.parse(sessionStorage.getItem(RATEES));
  sessionStorage.removeItem(RATEES);
  if (avant?.email === $("email").textContent) for (const c of avant.conversations) await envoyer(c).catch(() => { ajoutees = false; });
  if (sessionStorage.getItem(AJOUTER)) {
    sessionStorage.removeItem(AJOUTER);
    const locales = page.locales();
    try {
      for (const c of [...locales].reverse()) await envoyer(c); // la plus récente en dernier : elle sera en haut
      page.viderLocales();
    } catch { ajoutees = false; }
  }
  const r = await appeler("/conversations");
  if (!r.ok) throw new Error();
  page.afficher(await r.json());
  if (!ajoutees) note("Certaines conversations n'ont pas pu être ajoutées. Elles restent dans ce navigateur.");
}

async function quitter(chemin, methode) {
  await Promise.all([...attente.keys()].map(vider));
  try {
    const r = await appeler(chemin, { method: methode });
    if (!r.ok && r.status !== 401) throw new Error();
  } catch { return note("L'opération n'a pas abouti. Réessayez."); }
  ratees.clear();
  montrer(null);
  page.afficher(page.locales(), true);
}

export const compte = {
  get actif() { return actif; },

  async demarrer(fonctions) {
    page = fonctions;
    const resultat = location.hash;
    if (resultat.startsWith("#connexion-")) history.replaceState(null, "", location.pathname);
    try {
      const { possible, compte: qui } = await (await appeler("/moi")).json();
      $("compte").hidden = !possible && !qui;
      montrer(qui);
      if (qui) await recuperer();
    } catch { if (actif) note("Vos conversations n'ont pas pu être chargées. Rechargez la page."); }
    if (!actif) sessionStorage.removeItem(AJOUTER);
    if (resultat === "#connexion-echouee") note("La connexion n'a pas abouti. Réessayez.");
  },

  // Regroupe les changements rapprochés : une case cochée, une lettre tapée.
  enregistrer(conv) {
    clearTimeout(attente.get(conv));
    attente.set(conv, setTimeout(() => vider(conv), 800));
  },
  async supprimer(conv) {
    clearTimeout(attente.get(conv));
    attente.delete(conv);
    ratees.delete(conv);
    try {
      const r = await appeler(`/conversations/${conv.id}`, { method: "DELETE" });
      if (!r.ok) probleme(r.status);
    } catch { probleme(); }
  },
};

/* ---------- Boutons ---------- */
$("inscription").onclick = () => ouvrirFenetre("inscription");
$("connexion").onclick = () => ouvrirFenetre("connexion");
$("google").onclick = () => {
  if ($("ajouter").checked) sessionStorage.setItem(AJOUTER, "1");
  if (ratees.size) sessionStorage.setItem(RATEES, JSON.stringify({ email: $("email").textContent, conversations: [...ratees] }));
  location.href = `${SERVEUR}api/compte/connexion`;
};
$("sans-compte").onclick = () => $("fenetre").close();
$("moi").onclick = () => ouvrirOptions($("options").hidden);
$("sortir").onclick = () => quitter("/sortir", "POST");
$("supprimer-compte").onclick = () => {
  if (confirm("Supprimer votre compte et toutes ses conversations ? Cette action est définitive.")) quitter("", "DELETE");
};
document.addEventListener("click", (e) => { if (!e.target.closest("#compte")) ouvrirOptions(false); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("options").hidden) { ouvrirOptions(false); $("moi").focus(); }
});
addEventListener("online", () => { for (const c of ratees) vider(c); });
// Page fermée avant la fin du délai : on envoie ce qui reste.
addEventListener("pagehide", () => { for (const c of attente.keys()) envoyer(c, { keepalive: true }).catch(() => {}); });
