// Page « Contrôler un contrat ». Le contrat n'est gardé ni par le serveur, ni par le navigateur.
import { SERVEUR } from "./adresse.js";

const $ = (id) => document.getElementById(id);
const OCTETS_MAX = 5_000_000;
const EXEMPLES = [
  ["contrat-incomplet", "Portalys Démo et Verdier Logistique Démo", "Cheffe de projet informatique, 6 mois"],
  ["contrat-complet", "Portalys Démo et Clinique du Modèle Démo", "Ingénieur qualité, 12 mois"],
  ["contrat-pieges", "Portalys Démo et Atelier Métal Démo", "Technicien de maintenance, 40 mois"],
];
const STATUTS = { absente: "Absente", a_verifier: "À vérifier", presente: "En ordre" };
let requete = null;

function el(tag, props = {}, ...enfants) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...enfants.filter(Boolean));
  return n;
}
const bouton = (textContent, onclick, className = "lien") => el("button", { type: "button", className, textContent, onclick });
const annoncer = (t) => { $("annonce").textContent = t; };

function afficher(contenu) {
  $("controle").replaceChildren(contenu);
  $("controle").scrollTop = 0;
  contenu.querySelector("h1").focus({ preventScroll: true });
}
const titre = (textContent) => el("h1", { textContent, tabIndex: -1 });

async function copier(b, texte) {
  const avant = b.textContent;
  try { await navigator.clipboard.writeText(texte); b.textContent = "Copié"; annoncer("Texte copié"); }
  catch { b.textContent = "Copie impossible"; }
  setTimeout(() => { b.textContent = avant; }, 1600);
}

// ---------- Dépôt ----------
function depot(erreur = "") {
  const choix = el("input", { type: "file", id: "fichier", className: "invisible", accept: ".pdf,.docx,application/pdf", onchange: () => envoyerFichier(choix.files[0]) });
  const zone = el("label", { className: "depot", htmlFor: "fichier" },
    el("b", { textContent: "Déposer un contrat" }),
    el("span", { textContent: "Glissez le fichier ici, ou cliquez pour le choisir. PDF ou Word (.docx), 5 Mo au maximum." }));
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("survol"); };
  zone.ondragleave = () => zone.classList.remove("survol");
  zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("survol"); envoyerFichier(e.dataTransfer.files[0]); };
  afficher(el("div", { className: "depart" },
    titre("Contrôler un contrat commercial"),
    el("p", { textContent: "L'outil cherche les 9 mentions prévues par le Code du travail pour le contrat entre une société de portage salarial et son client, puis vérifie les dates." }),
    erreur && el("p", { className: "avis erreur", role: "alert", textContent: erreur }),
    choix, zone,
    el("p", { className: "consigne" }, el("b", { textContent: "Utilisez un contrat fictif ou anonymisé. " }),
      "Remplacez les noms, les adresses et les autres données personnelles avant le dépôt. Le texte est envoyé à OpenAI pour l'analyse. RiskAct AI ne l'enregistre pas. ",
      el("a", { href: "confidentialite/", textContent: "Confidentialité" })),
    el("h2", { textContent: "Ou essayez avec un contrat inventé" }),
    el("ul", { className: "exemples-contrats" }, ...EXEMPLES.map(([nom, parties, mission]) => el("li", {},
      el("button", { type: "button", onclick: () => envoyerExemple(nom, parties) }, el("b", { textContent: parties }), el("span", { textContent: mission })))))));
}

function envoyerFichier(fichier) {
  if (!fichier) return;
  if (fichier.size > OCTETS_MAX) return depot("Ce fichier dépasse 5 Mo.");
  controler(fichier.name, async () => fichier);
}
const envoyerExemple = (nom, parties) => controler(parties, async (signal) => {
  const r = await fetch(`exemples/${nom}.txt`, { signal });
  if (!r.ok) throw new Error();
  return r.blob();
});

async function controler(nom, charger) {
  requete?.abort();
  const moi = requete = new AbortController();
  afficher(el("div", { className: "depart" }, titre("Lecture du contrat"),
    el("p", { className: "lecture", textContent: `${nom}. Cela prend quelques secondes.` }), bouton("Annuler", () => { fermer(); ouvrir(); }, "clair")));
  annoncer("Lecture du contrat en cours");
  let erreur = "Le serveur ne répond pas. Vérifiez votre connexion, puis réessayez.";
  try {
    const r = await fetch(`${SERVEUR}api/contrat`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: await charger(moi.signal), signal: moi.signal });
    const donnees = await r.json().catch(() => ({}));
    if (requete !== moi) return;
    if (r.ok && donnees.contrat) { requete = null; return resultat(nom, donnees); }
    erreur = r.ok ? "Ce document ne ressemble pas à un contrat commercial entre une société de portage salarial et une entreprise cliente. Vérifiez le fichier déposé."
      : typeof donnees.detail === "string" && r.status !== 403 ? donnees.detail : "Le contrôle n'a pas pu être terminé. Réessayez dans un instant.";
  } catch { if (requete !== moi) return; }
  requete = null;
  depot(erreur);
}

// ---------- Résultat ----------
function viser(cle) {
  document.querySelectorAll("#papier .vise").forEach((m) => m.classList.remove("vise"));
  const passages = [...document.querySelectorAll("#papier mark")].filter((m) => m.cles.includes(cle));
  passages.forEach((m) => m.classList.add("vise"));
  passages[0]?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
function point(p) {
  const article = p.ref.split(",")[0];
  return el("li", { className: `point ${p.statut}` },
    el("div", { className: "ligne" }, el("h3", { textContent: p.titre }), el("span", { className: "statut", textContent: p.libelle || STATUTS[p.statut] })),
    p.detail && el("p", { textContent: p.detail }),
    el("div", { className: "liens" },
      el("a", { href: `https://code.travail.gouv.fr/code-du-travail/${article.toLowerCase()}`, target: "_blank", rel: "noopener", textContent: `Article ${p.ref}` }),
      p.extrait && bouton("Voir dans le contrat", () => viser(p.cle))),
    p.proposition && el("div", { className: "propose" }, el("b", { textContent: "Texte proposé, à compléter" }), el("p", { textContent: p.proposition }),
      bouton("Copier", (e) => copier(e.target, p.proposition))));
}
function resultat(nom, { dates, mentions, passages }) {
  const points = [...dates, ...mentions];
  const avec = (statut) => points.filter((p) => p.statut === statut);
  const [corriger, verifier, ordre] = [avec("absente"), avec("a_verifier"), avec("presente")];
  const corrections = points.filter((p) => p.proposition).map((p) => `${p.titre} (${p.ref})\n${p.proposition}`).join("\n\n");
  const bilan = corriger.length || verifier.length
    ? [corriger.length && `${corriger.length} à corriger`, verifier.length && `${verifier.length} à vérifier`, `${ordre.length} en ordre`].filter(Boolean).join(", ")
    : `Les ${ordre.length} points contrôlés sont en ordre`;
  const groupe = (t, liste) => liste.length > 0 && el("section", {}, el("h2", { textContent: `${t} (${liste.length})` }), el("ul", {}, ...liste.map(point)));
  const papier = el("div", { id: "papier", tabIndex: 0, role: "region", ariaLabel: "Texte du contrat" },
    ...passages.map((p) => p.cles.length ? el("mark", { textContent: p.texte, cles: p.cles }) : document.createTextNode(p.texte)));
  afficher(el("div", { className: "resultat" },
    el("header", {}, el("div", {}, titre(bilan), el("p", { textContent: nom })),
      el("div", { className: "commandes-contrat" },
        corrections && bouton("Copier les corrections", (e) => copier(e.target, corrections), "principal"),
        bouton("Autre contrat", () => depot(), "clair"))),
    el("div", { className: "colonnes" },
      el("div", { className: "points" }, groupe("À corriger", corriger), groupe("À vérifier", verifier), groupe("En ordre", ordre),
        el("p", { className: "rappel", textContent: "L'outil repère, une personne décide. Il peut se tromper et ne remplace pas un avis juridique. Le salarié porté doit aussi recevoir une copie du contrat dans le même délai (article L1254-22)." })),
      papier)));
  annoncer(bilan);
}

function ouvrir() {
  document.body.classList.add("page-contrat");
  $("controle").hidden = false;
  $("controler").setAttribute("aria-current", "page");
  depot();
}
function fermer() {
  requete?.abort();
  requete = null;
  document.body.classList.remove("page-contrat");
  $("controle").hidden = true;
  $("controle").replaceChildren(); // le contrat ne reste pas dans la page
  $("controler").removeAttribute("aria-current");
}
export const controle = { ouvrir, fermer };
