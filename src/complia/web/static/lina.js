// Lina : visage, voix et micro. Elle ne répond pas elle-même : elle envoie la question au chat (app.js),
// puis dit le résumé oral préparé par le serveur (oral.py).
// Vidéo : Simli anime le visage, OpenAI donne la voix. Sans vidéo : dessin animé et voix du navigateur.
import { video } from "./lina-video.js";
import { dessin } from "./lina-dessin.js";

const $ = (id) => document.getElementById(id);
const synthese = window.speechSynthesis;
const scene = $("scene"), micro = $("micro");

const BONJOUR = "Bonjour, je suis Lina, une assistante IA. Je réponds à vos questions sur l'AI Act, le RGPD et le portage salarial, mais je ne donne pas d'avis juridique. Quelle est votre question ?";
const RETOUR = "Me voilà. Que voulez-vous savoir ?";
const ECHEC = "La réponse n'a pas pu être terminée. Le détail est à l'écran.";
const PATIENCE = "Je continue l'analyse des textes. Merci de patienter.";
const SILENCE_MAX = 25000; // pendant l'analyse, Lina parle au moins toutes les 25 s : Simli coupe après 60 s sans parole
const STATUTS = { repos: "", connexion: "Connexion", ecoute: "J'écoute", reflexion: "Je consulte les textes", parle: "Je réponds", pause: "Micro coupé" };

let chat = null;           // donné par app.js : { envoyer, occupe, dejaParle, annoncer }
let actif = false, muet = false, silences = 0, ecouteur = null;
let tour = 0;              // change à chaque interruption : les réponses en retard sont ignorées
let parole = Promise.resolve(), enParole = false, oralAttendu = false;
let connexion = Promise.resolve();
let patiente = false;      // Lina parle pendant l'analyse, sans donner encore de réponse
let finParole = 0, passages = {}, minuterie = null;

function etat(e) {
  scene.dataset.etat = e;
  dessin.etat(e);
  $("statut").textContent = STATUTS[e === "parle" && patiente ? "reflexion" : e];
  micro.textContent = e === "parle" ? "Interrompre" : muet ? "Activer le micro" : "Couper le micro";
}

/* ---------- Texte affiché et texte dit ---------- */
function legende(phrases) {
  $("dit").replaceChildren(...phrases.map((p, i) => Object.assign(document.createElement("span"), { textContent: `${p} `, className: i ? "" : "dite" })));
}
function phraseDite(i) {
  const dit = $("dit");
  [...dit.children].forEach((s, j) => s.classList.toggle("dite", i === j));
  dit.scrollTop = dit.children[i].offsetTop - dit.offsetTop;
}
function message(texte) { legende([texte]); chat.annoncer(texte); }

// Coupe en phrases, puis regroupe les plus courtes. La première part seule, pour parler vite.
function couper(texte) {
  const groupes = [];
  for (const p of texte.split(/(?<=[.!?])\s+(?=[\p{Lu}«])/u)) {
    const d = groupes.length - 1;
    if (d > 0 && groupes[d].length + p.length < 150) groupes[d] += ` ${p}`;
    else groupes.push(p);
  }
  return groupes;
}
// Adapte le texte à l'oral : sigles et symboles lisibles, aucune citation [n].
const pourOral = (t) => t.replace(/\[\d[\d,;\s-]*\]/g, "").replace(/[*_#`|«»]/g, "").replace(/[\u00a0\u202f]/g, " ")
  .replace(/(\d) (?=\d{3}(?!\d))/g, "$1").replace(/€/g, "euros").replace(/%/g, "pour cent")
  .replace(/\bIA\b/g, "I A").replace(/\bAI\b/g, "A I").replace(/\s+/g, " ").trim();

/* ---------- Parler ---------- */
function choisirVoix() {
  const fr = synthese.getVoices().filter((v) => v.lang.toLowerCase().startsWith("fr"));
  for (const nom of [/(denise|vivienne|eloise).*natural/i, /natural/i, /google/i, /audrey|am[ée]lie|marie|julie|hortense/i]) {
    const v = fr.find((x) => nom.test(x.name));
    if (v) return v;
  }
  return fr[0] ?? null;
}
function taire() {
  synthese?.cancel();
  video.couper();
  dessin.taire();
}
function direAuNavigateur(texte, encore) {
  return new Promise((fini) => {
    const p = new SpeechSynthesisUtterance(texte);
    const garde = setTimeout(fini, 4000 + texte.length * 130); // certains navigateurs oublient de prévenir de la fin
    p.lang = "fr-FR";
    p.voice = choisirVoix();
    p.onstart = () => { if (encore()) dessin.lire(texte); };
    p.onboundary = (e) => { if (encore()) dessin.recaler(e.charIndex); };
    p.onend = p.onerror = () => { clearTimeout(garde); fini(); };
    synthese.speak(p);
  });
}
async function lire(texte) {
  arreterEcoute();
  const moi = ++tour;
  const encore = () => actif && moi === tour;
  taire();
  enParole = true;
  await connexion;
  if (!encore()) return;
  const phrases = couper(texte), aDire = phrases.map(pourOral);
  legende(phrases);
  let i = 0;
  if (video.active) {
    i = await video.dire(aDire, (n) => { if (encore()) { etat("parle"); phraseDite(n); } });
    if (!encore()) return;
    if (i < aDire.length) video.arreter(); // coupure : le dessin reprend à la phrase perdue
  }
  for (; i < aDire.length && synthese; i++) {
    etat("parle"); phraseDite(i);
    await direAuNavigateur(aDire[i], encore);
    if (!encore()) return;
    dessin.taire();
  }
  enParole = false;
  finParole = Date.now();
  suite();
}
function dire(texte, enAttendant = false) {
  if (!actif) return;
  patiente = enAttendant;
  parole = lire(texte);
}

// Après une phrase ou une interruption : attendre la réponse en cours, sinon écouter.
function suite() {
  if (!actif) return;
  if (oralAttendu || chat.occupe()) etat("reflexion"); else ecouter();
}
function interrompre() {
  tour++;
  taire();
  enParole = false;
  finParole = Date.now();
}

/* ---------- Écouter ---------- */
function arreterEcoute() {
  const e = ecouteur;
  ecouteur = null;
  try { e?.abort(); } catch { /* déjà arrêté */ }
}
function ecouter() {
  arreterEcoute();
  const Reconnaissance = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (muet || !Reconnaissance) return etat("pause");
  const e = ecouteur = new Reconnaissance();
  let final = "", erreur = "";
  e.lang = "fr-FR";
  e.interimResults = true;
  e.onresult = (ev) => {
    if (ecouteur !== e) return;
    const tout = [...ev.results];
    final = tout.filter((r) => r.isFinal).map((r) => r[0].transcript).join(" ").trim();
    legende([`« ${tout.map((r) => r[0].transcript).join(" ").trim()} »`]);
  };
  e.onerror = (ev) => { erreur = ev.error; };
  e.onend = () => {
    if (ecouteur !== e) return;
    ecouteur = null;
    if (final) { silences = 0; return chat.envoyer(final.slice(0, 2000)); }
    if (["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"].includes(erreur)) {
      muet = true;
      message(erreur === "not-allowed"
        ? "Le micro est bloqué. Autorisez-le dans votre navigateur, ou écrivez votre question : je réponds à voix haute."
        : "Le micro ne fonctionne pas ici. Écrivez votre question : je réponds à voix haute.");
      return etat("pause");
    }
    // Après trois silences, on coupe le micro et la vidéo, qui est décomptée tant qu'elle est ouverte.
    if (++silences >= 3) { muet = true; video.arreter(); return etat("pause"); }
    setTimeout(() => { if (actif && !ecouteur && scene.dataset.etat === "ecoute") ecouter(); }, 300);
  };
  etat("ecoute");
  try { e.start(); } catch { muet = true; etat("pause"); }
}

/* ---------- Conversation ---------- */
function montrer(vue) { document.body.dataset.lina = vue; } // repos, avant ou appel (voir style.css)

function commencer(avecMicro) {
  actif = true;
  muet = !avecMicro;
  silences = 0;
  montrer("appel");
  legende([""]);
  etat("connexion");
  synthese?.speak(new SpeechSynthesisUtterance("")); // Safari n'autorise la voix que si elle démarre pendant le clic
  connexion = video.demarrer();
  dire(chat.dejaParle() ? RETOUR : BONJOUR);
  if (avecMicro && !(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    muet = true;
    chat.annoncer("Votre navigateur ne permet pas de parler au micro. Écrivez votre question : Lina répond à voix haute.");
  }
  $("terminer").focus({ preventScroll: true });
}
function terminer() {
  if (!actif) return;
  actif = false;
  interrompre();
  arreterEcoute();
  clearInterval(minuterie);
  oralAttendu = false;
  video.arreter();
  montrer("repos");
  etat("repos");
}

// Phrases dites pendant l'analyse, au rythme des vrais agents.
function annonce(agent) {
  const n = passages[agent] = (passages[agent] ?? 0) + 1;
  if (agent === "chercheur") return n === 1 ? "Je consulte l'AI Act et le RGPD. Cela prend environ une minute. Vous voyez chaque étape à l'écran." : "Le Vérificateur demande une reprise. Je cherche d'autres extraits.";
  if (agent === "reponse_simple") return "Je consulte les textes.";
  if (agent === "verificateur" && passages.analyste) return n === 1 ? "L'analyse est écrite. Le Vérificateur relit les citations." : "Le Vérificateur relit la nouvelle version.";
  return "";
}

export const lina = {
  get actif() { return actif; },
  brancher(fonctions) { chat = fonctions; },
  quitter() { terminer(); montrer("repos"); },

  debutQuestion() {
    if (!actif) return;
    interrompre();
    arreterEcoute();
    passages = {};
    oralAttendu = false;
    legende([""]);
    etat("reflexion");
    clearInterval(minuterie);
    minuterie = setInterval(() => {
      if (actif && chat.occupe() && !enParole && !oralAttendu && Date.now() - finParole > SILENCE_MAX) dire(PATIENCE, true);
    }, 1000);
  },

  async evenement(e) {
    if (!actif) return;
    if (e.type === "etape" && e.statut === "en_cours") {
      const texte = annonce(e.agent);
      if (texte && !enParole) dire(texte, true);
    } else if (e.type === "oral") {
      clearInterval(minuterie); // le résumé arrive : plus de phrase d'attente
      oralAttendu = true;
      // On laisse finir la phrase en cours, 6 secondes au plus.
      if (enParole) await Promise.race([parole, new Promise((r) => setTimeout(r, 6000))]);
      if (!actif || !oralAttendu) return;
      oralAttendu = false;
      dire(e.texte);
    }
  },

  finQuestion(statut) {
    clearInterval(minuterie);
    if (!actif) return;
    if (statut === "fini") { if (!enParole && !oralAttendu) suite(); return; }
    oralAttendu = false;
    interrompre();
    if (statut === "erreur") dire(ECHEC); else suite();
  },
};

/* ---------- Boutons ---------- */
etat("repos");
synthese?.getVoices();
for (const b of document.querySelectorAll(".parler-lina")) b.addEventListener("click", () => { montrer("avant"); $("avec-micro").focus({ preventScroll: true }); });
$("avec-micro").onclick = () => commencer(true);
$("sans-micro").onclick = () => commencer(false);
$("annuler-lina").onclick = () => { montrer("repos"); $("message").focus({ preventScroll: true }); };
$("terminer").onclick = () => { terminer(); $("message").focus({ preventScroll: true }); };
micro.onclick = () => {
  silences = 0;
  if (scene.dataset.etat === "parle") { interrompre(); return suite(); }
  muet = !muet;
  if (scene.dataset.etat === "ecoute") arreterEcoute();
  if (["ecoute", "pause"].includes(scene.dataset.etat)) suite(); else etat(scene.dataset.etat);
};
addEventListener("pagehide", terminer);
