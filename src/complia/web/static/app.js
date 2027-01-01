import { enLigne, markdown } from "./rendu.js";
import { lina } from "./lina.js";
import { SERVEUR } from "./adresse.js";
import { compte } from "./compte.js";
import { controle } from "./contrat.js";

const $ = (id) => document.getElementById(id);
const CLE = "complia.conversations";
const AGENTS = {
  pilote: "Lecture de la demande",
  aiguilleur: "Aiguilleur",
  reponse_simple: "Recherche et réponse",
  classifieur: "Classifieur",
  chercheur: "Chercheur",
  analyste: "Analyste",
  verificateur: "Vérificateur",
  redaction: "Rédaction",
  mise_en_forme: "Mise en forme",
};
const NIVEAUX = [["minimal", "Minimal"], ["risque limité", "Limité"], ["haut risque", "Haut risque"], ["interdit", "Interdit"]];

let conversations = charger(); // celles de ce navigateur, ou celles du compte
let courante = null;   // conversation affichée
let requete = null;    // { controleur, message } pendant une réponse
let messageSources = null;

function charger() {
  try { return preparer(JSON.parse(localStorage.getItem(CLE)) ?? []); } catch { return []; }
}
function preparer(liste) {
  for (const c of liste) {
    c.id ??= crypto.randomUUID();
    // Une réponse coupée par une fermeture de page ne doit pas rester « en cours ».
    for (const m of c.messages) if (m.statut === "en_cours") m.statut = "arrete";
  }
  return liste;
}
function sauver(conv = courante) {
  if (compte.actif) { if (conversations.includes(conv)) compte.enregistrer(conv); return; }
  while (true) {
    try { localStorage.setItem(CLE, JSON.stringify(conversations)); return; }
    catch { if (conversations.length < 2) return; conversations.pop(); } // stockage plein : on retire la plus ancienne
  }
}
function el(tag, props = {}, ...enfants) {
  const { data, ...reste } = props;
  const n = Object.assign(document.createElement(tag), reste);
  if (data) Object.assign(n.dataset, data);
  n.append(...enfants.filter((e) => e != null && e !== false));
  return n;
}
const html = (tag, className, contenu) => el(tag, { className, innerHTML: contenu });
const annoncer = (t) => { $("annonce").textContent = t; };

// ---------- Conversations ----------
function afficherMenu() {
  $("conversations").replaceChildren(...conversations.map((c) => el("li", { className: c === courante ? "active" : "" },
    el("button", { type: "button", className: "ouvrir", textContent: c.titre, title: c.titre, onclick: () => ouvrir(c) }),
    el("button", { type: "button", className: "supprimer", textContent: "×", ariaLabel: `Supprimer « ${c.titre} »`, onclick: () => supprimer(c) }))));
}
function ouvrir(c) {
  arreter();
  controle.fermer();
  courante = c;
  fermerSources(); basculerMenu(false);
  $("fil").replaceChildren(...(c?.messages ?? []).map(creerArticle));
  $("accueil").hidden = Boolean(c);
  afficherMenu();
  $("defilement").scrollTop = c ? $("defilement").scrollHeight : 0;
  if (matchMedia("(min-width: 900px)").matches) $("message").focus();
}
function supprimer(c) {
  if (!confirm(`Supprimer la conversation « ${c.titre} » ?`)) return;
  if (c === courante) ouvrir(null);
  conversations = conversations.filter((x) => x !== c);
  if (compte.actif) compte.supprimer(c); else sauver();
  afficherMenu();
}
function basculerMenu(ouvert) {
  document.body.classList.toggle("menu-ouvert", ouvert);
  $("ouvrir-menu").setAttribute("aria-expanded", ouvert);
}

// ---------- Texte envoyé au serveur ----------
function blocsEnTexte(b) {
  if (!b) return "";
  return [
    b.introduction,
    ...b.tableaux.map((t) => [`Tableau : ${t.titre}`, t.colonnes.join(" | "), t.colonnes.map(() => "---").join(" | "), ...t.lignes.map((l) => l.join(" | "))].join("\n")),
    ...b.formulaires.map((f) => `Formulaire : ${f.titre}\n${f.champs.map((c) => `- ${c.label}`).join("\n")}`),
    ...b.listes.map((l) => `Liste : ${l.titre}\n${l.elements.map((e) => `- ${e}`).join("\n")}`),
  ].filter(Boolean).join("\n\n");
}
const texteComplet = (m) => [m.texte, blocsEnTexte(m.blocs)].filter(Boolean).join("\n\n");

// ---------- Envoi ----------
async function envoyer(message, { action = null, titre } = {}) {
  if (requete || !message.trim()) return;
  if (!courante) {
    courante = { id: crypto.randomUUID(), titre: (titre ?? message).slice(0, 80), messages: [] };
    conversations.unshift(courante);
    $("accueil").hidden = true;
  }
  const conv = courante;
  const historique = conv.messages.slice(-12).map((m) => ({ id: m.id, role: m.role, texte: texteComplet(m).slice(0, 30000) }));
  const question = { id: crypto.randomUUID(), role: "user", texte: message };
  const m = { id: crypto.randomUUID(), role: "assistant", texte: "", etapes: [], sources: [], statut: "en_cours", envoi: { message, action } };
  conv.messages.push(question, m);
  $("fil").append(creerArticle(question), creerArticle(m));
  afficherMenu(); descendre(true);

  const controleur = new AbortController();
  requete = { controleur, message: m };
  majBouton(); annoncer("Réponse en cours"); lina.debutQuestion();
  try {
    const r = await fetch(`${SERVEUR}api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, historique, action, lina: lina.actif }), signal: controleur.signal,
    });
    if (!r.ok) throw new Error(r.status === 429 ? (await r.json()).detail : r.status === 422 ? "Ce message est trop long. Raccourcissez-le, puis renvoyez-le." : `Le serveur a répondu avec l'erreur ${r.status}.`);
    const lecteur = r.body.pipeThrough(new TextDecoderStream()).getReader();
    for (let reste = ""; ;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      const lignes = (reste + value).split("\n");
      reste = lignes.pop();
      for (const l of lignes) if (l) { const e = JSON.parse(l); appliquer(conv, m, e); lina.evenement(e); }
    }
    if (m.statut === "en_cours") throw new Error("La connexion au serveur s'est interrompue avant la fin.");
  } catch (e) {
    if (e.name === "AbortError") m.statut = "arrete";
    else { m.statut = "erreur"; m.erreur = e instanceof TypeError ? "Le serveur RiskAct AI est injoignable. Réessayez dans un instant." : e.message; }
  }
  requete = null;
  m.etapes = m.etapes.filter((e) => e.statut === "fait");
  majArticle(m); majBouton(); sauver(conv); descendre();
  annoncer({ fini: "Réponse terminée", arrete: "Réponse arrêtée" }[m.statut] ?? m.erreur);
  lina.finQuestion(m.statut);
}
function arreter() { requete?.controleur.abort(); }

function appliquer(conv, m, e) {
  switch (e.type) {
    case "etape": {
      const enCours = m.etapes.findLast((x) => x.agent === e.agent && x.statut === "en_cours");
      if (e.statut === "fait" && enCours) Object.assign(enCours, { statut: "fait", detail: e.detail });
      else m.etapes.push({ agent: e.agent, statut: e.statut, detail: e.detail });
      break;
    }
    case "risque": m.risque = e; break;
    case "sources": m.sources = e.sources; break;
    case "texte_debut": m.texte = ""; break;
    case "texte": m.texte += e.delta; break;
    case "texte_final": m.texte = e.texte; break;
    case "verdict": m.verdict = e.verdict; break;
    case "blocs": m.blocs = e; break;
    case "general": m.general = true; break;
    case "reprise": {
      const avant = conv.messages.find((x) => x.id === e.id);
      if (avant) Object.assign(m, { sources: avant.sources, verdict: avant.verdict, general: avant.general });
      break;
    }
    case "erreur": m.statut = "erreur"; m.erreur = e.message; break;
    case "fin": m.statut = "fini"; break;
  }
  planifier(m);
}
let attente = null;
function planifier(m) {
  attente ??= setTimeout(() => { attente = null; majArticle(m); descendre(); }, 60);
}
function descendre(force = false) {
  const d = $("defilement");
  if (force) suivre = true;
  if (suivre) d.scrollTop = d.scrollHeight;
}
let suivre = true;
$("defilement").addEventListener("scroll", (e) => {
  const d = e.target;
  suivre = d.scrollHeight - d.scrollTop - d.clientHeight < 80;
});

// ---------- Messages ----------
function creerArticle(m) {
  const a = el("article", { className: m.role, id: `m-${m.id}` });
  if (m.role === "user") a.append(el("p", { textContent: m.texte }));
  else remplir(a, m);
  return a;
}
function majArticle(m) {
  const a = $(`m-${m.id}`);
  if (a) remplir(a, m);
}
function remplir(a, m) {
  const n = m.sources.length;
  const enCours = m.statut === "en_cours";
  const corps = m.texte ? html("div", "texte", markdown(m.texte, n)) : null;
  const detailsOuverts = [...a.querySelectorAll("details")].filter((d) => d.open).map((d) => d.className);
  const repliable = m.blocs?.principal && corps;

  a.replaceChildren(...[
    etapes(m, enCours),
    m.risque && echelle(m.risque),
    m.general && el("p", { className: "avis", textContent: "Conseil général : cette réponse ne s'appuie pas sur les textes indexés. Vérifiez-la avant de l'utiliser." }),
    m.blocs?.principal && blocs(m, n),
    repliable ? el("details", { className: "integral" }, el("summary", { textContent: "Lire la réponse rédigée" }), corps) : corps,
    m.blocs && !m.blocs.principal && blocs(m, n),
    m.verdict === "a_refaire" && !enCours && el("p", { className: "avis", textContent: "Le Vérificateur a relevé des citations manquantes ou douteuses. Comparez les extraits avant de vous appuyer sur cette réponse." }),
    m.statut === "arrete" && el("p", { className: "avis", textContent: "Réponse arrêtée." }),
    m.statut === "erreur" && el("p", { className: "avis erreur" }, m.erreur),
    !enCours && actions(m),
  ].filter(Boolean));
  for (const d of a.querySelectorAll("details")) if (detailsOuverts.includes(d.className)) d.open = true;
}
function etapes(m, enCours) {
  if (!m.etapes.length) return enCours ? el("ul", { className: "etapes" }, el("li", { className: "en_cours", textContent: "Envoi" })) : null;
  const liste = el("ul", { className: "etapes" }, ...m.etapes.map((e) =>
    el("li", { className: e.statut }, AGENTS[e.agent] ?? e.agent, e.detail && el("span", { textContent: e.detail }))));
  if (enCours) return liste;
  return el("details", { className: "travail" }, el("summary", { textContent: m.etapes.length > 1 ? `Travail des agents : ${m.etapes.length} étapes` : "Travail des agents : 1 étape" }), liste);
}
function echelle(r) {
  return el("section", { className: "risque" },
    el("ol", { className: "echelle" }, ...NIVEAUX.map(([cle, nom]) => {
      const actif = cle === r.categorie_risque;
      const li = el("li", { textContent: nom, className: actif ? "actif" : "", data: { niveau: cle } });
      if (actif) li.setAttribute("aria-current", "true");
      return li;
    })),
    el("p", {}, r.justification),
    el("p", { className: "perso", textContent: r.donnees_perso ? "Données personnelles : oui, le RGPD s'applique aussi." : "Données personnelles : non détectées." }));
}
function actions(m) {
  const b = [];
  if (m.sources.length) b.push(el("button", { type: "button", textContent: `Textes cités (${m.sources.length})`, onclick: () => ouvrirSources(m) }));
  if (texteComplet(m) && m.statut === "fini") {
    b.push(boutonCopier("Copier", () => texteComplet(m)));
    if (!m.blocs?.formulaires.length) b.push(el("button", { type: "button", textContent: "Imprimer ou PDF", onclick: () => imprimer($(`m-${m.id}`)) }));
  }
  if (m.statut !== "fini" && m.envoi) b.push(el("button", { type: "button", textContent: "Réessayer", onclick: () => reessayer(m) }));
  return b.length ? el("div", { className: "actions" }, ...b) : null;
}
function reessayer(m) {
  if (requete) return;
  const i = courante.messages.indexOf(m);
  if (i < 1) return;
  for (const x of courante.messages.splice(i - 1)) $(`m-${x.id}`)?.remove();
  envoyer(m.envoi.message, { action: m.envoi.action });
}
function boutonCopier(nom, texte) {
  return el("button", { type: "button", textContent: nom, onclick: async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(texte()); b.textContent = "Copié"; } catch { b.textContent = "Copie refusée"; }
    setTimeout(() => { b.textContent = nom; }, 1600);
  } });
}
function imprimer(cible) {
  document.body.classList.add("impression");
  cible.classList.add("a-imprimer");
  const fermes = [...cible.querySelectorAll("details.integral:not([open])")];
  fermes.forEach((d) => { d.open = true; });
  addEventListener("afterprint", () => {
    document.body.classList.remove("impression");
    cible.classList.remove("a-imprimer");
    fermes.forEach((d) => { d.open = false; });
  }, { once: true });
  print();
}

// ---------- Blocs riches ----------
function blocs(m, n) {
  const b = m.blocs;
  return el("div", { className: "blocs" },
    b.introduction && b.principal && html("p", "intro", enLigne(b.introduction, n)),
    ...b.tableaux.map((t) => tableau(t, n)),
    ...b.listes.map((l) => liste(l, n)),
    ...b.formulaires.map((f, i) => formulaire(f, m, i, n)));
}
function tableau(t, n) {
  const lignes = t.lignes.map((l) => `<tr>${l.map((c) => `<td>${enLigne(c, n)}</td>`).join("")}</tr>`).join("");
  const table = html("table", "", `<thead><tr>${t.colonnes.map((c) => `<th scope="col">${enLigne(c)}</th>`).join("")}</tr></thead><tbody>${lignes}</tbody>`);
  return el("section", { className: "bloc" },
    el("header", {}, el("h3", { textContent: t.titre }),
      el("div", { className: "actions" },
        boutonCopier("Copier", () => [t.colonnes, ...t.lignes].map((l) => l.join("\t")).join("\n")),
        el("button", { type: "button", textContent: "Télécharger pour Excel", onclick: () => telechargerCsv(t) }))),
    el("div", { className: "cadre-tableau", tabIndex: 0 }, table));
}
function telechargerCsv(t) {
  // L'apostrophe empêche Excel d'exécuter une cellule comme une formule.
  const cellule = (c) => `"${c.replace(/^[=+\-@\t]/, "'$&").replace(/"/g, '""')}"`;
  const csv = "\ufeff" + [t.colonnes, ...t.lignes].map((l) => l.map(cellule).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  el("a", { href: url, download: `${t.titre.normalize("NFD").replace(/[^\w]+/g, "-").toLowerCase() || "tableau"}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function liste(l, n) {
  l.coches ??= [];
  const compte = el("span", { className: "compte" });
  const maj = () => { compte.textContent = `${l.coches.filter(Boolean).length} sur ${l.elements.length}`; };
  maj();
  return el("section", { className: "bloc liste" },
    el("header", {}, el("h3", { textContent: l.titre }), compte),
    el("ul", {}, ...l.elements.map((e, i) => {
      const texte = html("span", "", enLigne(e, n));
      return el("li", {}, el("label", {}, el("input", { type: "checkbox", checked: Boolean(l.coches[i]), onchange: (ev) => { l.coches[i] = ev.target.checked; maj(); sauver(); } }), texte));
    })));
}
function formulaire(f, m, index, n) {
  f.valeurs ??= {};
  const melange = f.champs.some((c) => c.obligatoire); // sinon « facultatif » partout n'apprend rien
  const prefixe = `f-${m.id}-${index}`;
  const form = el("form", { className: "bloc formulaire" });
  const garder = (i, v) => { f.valeurs[i] = v; sauver(); };

  const champs = f.champs.map((c, i) => {
    const id = `${prefixe}-${i}`;
    const etiquette = [c.label, melange && !c.obligatoire && el("span", { className: "facultatif", textContent: "facultatif" })].filter(Boolean);
    const aide = c.aide && el("p", { className: "aide", id: `${id}-aide`, innerHTML: enLigne(c.aide, n) });
    const options = c.type === "oui_non" ? ["Oui", "Non"] : c.options;
    if (c.type === "oui_non" || c.type === "choix_multiple" || (c.type === "choix" && options.length <= 4)) {
      const multiple = c.type === "choix_multiple";
      const valeur = f.valeurs[i] ?? (multiple ? [] : "");
      return el("fieldset", {}, el("legend", {}, ...etiquette), aide, ...options.map((o) => el("label", { className: "option" },
        el("input", {
          type: multiple ? "checkbox" : "radio", name: id, value: o, required: !multiple && c.obligatoire,
          checked: multiple ? valeur.includes(o) : valeur === o,
          onchange: () => garder(i, multiple ? [...form.querySelectorAll(`[name="${id}"]:checked`)].map((x) => x.value) : o),
        }), o)));
    }
    let saisie;
    if (c.type === "choix") saisie = el("select", {}, el("option", { value: "", textContent: "Choisir" }), ...options.map((o) => el("option", { value: o, textContent: o })));
    else if (c.type === "texte_long") saisie = el("textarea", { rows: 3 });
    else saisie = el("input", { type: { date: "date", nombre: "number" }[c.type] ?? "text" });
    if (c.type === "nombre") saisie.step = "any";
    Object.assign(saisie, { id, value: f.valeurs[i] ?? "", required: c.obligatoire, oninput: () => garder(i, saisie.value) });
    if (aide) saisie.setAttribute("aria-describedby", aide.id);
    return el("div", { className: "champ" }, el("label", { htmlFor: id }, ...etiquette), aide, saisie);
  });

  const questionnaire = f.titre === "Décrire mon système d'IA";
  form.append(
    el("header", {}, el("h3", { textContent: f.titre })),
    f.description ? html("p", "aide", enLigne(f.description, n)) : "",
    ...champs,
    el("div", { className: "actions" },
      el("button", { type: "submit", className: "principal", textContent: questionnaire ? "Analyser mon système" : "Envoyer à RiskAct AI" }),
      el("button", { type: "button", textContent: "Imprimer ou PDF", onclick: () => imprimer(form) })));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (requete) return annoncer("Attendez la fin de la réponse en cours.");
    const reponses = f.champs.map((c, i) => [c.label, [f.valeurs[i] ?? []].flat().join(", ")]).filter(([, v]) => v.trim());
    if (!reponses.length) return annoncer("Remplissez au moins un champ.");
    const lignes = reponses.map(([l, v]) => `- ${l.replace(/\s*[?…:]$/, "")} : ${v}`).join("\n");
    envoyer(questionnaire ? `Voici mon système d'IA à évaluer :\n${lignes}` : `Voici le formulaire « ${f.titre} » rempli. Dis-moi ce qui manque ou pose problème.\n${lignes}`,
      { action: questionnaire ? "analyser" : null });
  };
  return form;
}

// ---------- Textes cités ----------
// Les PDF coupent chaque ligne : on recolle les phrases, sans changer un seul mot.
const recoller = (t) => t.replace(/-\n(?=\p{Ll})/gu, "-").replace(/([^.:;\n])\n(?!\s*(?:[-•–]|\(?\w{1,3}[).]\s|Article |ANNEX))/g, "$1 ");
function ouvrirSources(m, n = null) {
  messageSources = m;
  $("liste-sources").replaceChildren(...m.sources.map((s) => el("li", { id: `source-${s.n}`, className: s.n === n ? "visee" : "" },
    el("h3", {}, el("span", { className: "numero", textContent: s.n }), s.titre),
    el("blockquote", { textContent: recoller(s.extrait) }),
    s.lien ? el("p", {}, el("a", { href: s.lien, target: "_blank", rel: "noopener", textContent: `Lire ${/^\d|^[LRD]\d/.test(s.article) ? "l'article " : ""}${s.article}` }), ` (${s.version})`)
      : s.fichier ? el("a", { href: `${SERVEUR}textes/${encodeURIComponent(s.fichier)}#page=${s.page}`, target: "_blank", rel: "noopener", textContent: `Ouvrir le PDF, page ${s.page}` }) : el("p", { textContent: `Page ${s.page}` }))));
  $("sources").hidden = false;
  document.body.classList.add("sources-ouvertes");
  if (n) $(`source-${n}`)?.scrollIntoView({ block: "start" });
  else $("liste-sources").scrollTop = 0;
}
function fermerSources() {
  $("sources").hidden = true;
  document.body.classList.remove("sources-ouvertes");
}

// ---------- Commandes ----------
function majBouton() {
  $("envoyer").textContent = requete ? "Arrêter" : "Envoyer";
  $("envoyer").classList.toggle("arret", Boolean(requete));
}
function ajusterSaisie() {
  const t = $("message");
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
}
$("saisie").onsubmit = (e) => {
  e.preventDefault();
  if (requete) return arreter();
  const texte = $("message").value;
  if (!texte.trim()) return $("message").focus();
  $("message").value = ""; ajusterSaisie();
  envoyer(texte);
};
$("message").oninput = ajusterSaisie;
$("message").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!requete) $("saisie").requestSubmit(); }
};
$("nouvelle").onclick = () => ouvrir(null);
$("controler-accueil").onclick = $("controler").onclick = () => { lina.quitter(); ouvrir(null); controle.ouvrir(); };
$("ouvrir-menu").onclick = () => basculerMenu(!document.body.classList.contains("menu-ouvert"));
$("questionnaire").onclick = () => envoyer("Je veux évaluer mon système d'IA.", { action: "questionnaire", titre: "Évaluer mon système d'IA" });
$("exemples").onclick = (e) => { const b = e.target.closest("button"); if (b) envoyer(b.textContent); };
$("fermer-sources").onclick = fermerSources;
$("fil").addEventListener("click", (e) => {
  const c = e.target.closest(".cite");
  if (!c) return;
  e.preventDefault();
  const m = courante.messages.find((x) => `m-${x.id}` === c.closest("article").id);
  ouvrirSources(m, Number(c.dataset.n));
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { fermerSources(); basculerMenu(false); } });
document.addEventListener("click", (e) => {
  if (document.body.classList.contains("menu-ouvert") && !e.target.closest("#menu, #ouvrir-menu")) basculerMenu(false);
});

lina.brancher({
  envoyer: (texte) => envoyer(texte),
  occupe: () => Boolean(requete),
  dejaParle: () => Boolean(courante),
  annoncer,
});

if (conversations.length) sauver(); // garde les numéros donnés aux anciennes conversations
afficherMenu();
compte.demarrer({
  locales: charger,
  viderLocales: () => localStorage.removeItem(CLE),
  // `fermer` : à la déconnexion, la conversation du compte ne reste pas à l'écran.
  afficher(liste, fermer = false) {
    conversations = preparer(liste);
    // Une conversation de ce navigateur ne passe jamais dans le compte sans accord. Une nouvelle, commencée
    // pendant le chargement, y va.
    if (fermer || !courante || charger().some((c) => c.id === courante.id)) return ouvrir(null);
    conversations.unshift(courante);
    if (!requete) sauver();
    afficherMenu();
  },
});
