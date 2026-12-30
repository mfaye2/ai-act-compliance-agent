// Avatar dessiné de Lina : bouche, yeux et tête animés, sans aucune vidéo.
const svg = document.getElementById("avatar");
const el = (n) => svg.querySelector("." + n);
const levres = el("levres"), interieur = el("interieur"), dents = el("dents"), yeux = el("yeux"), pupilles = el("pupilles"), tete = el("tete");
// Forme de bouche par son : [ouverture, demi-largeur]
const FORMES = { a: [9, 12], e: [5, 13], i: [3, 14], o: [8, 8], u: [4, 6], y: [3, 13], m: [0, 11], b: [0, 11], p: [0, 11], f: [1.5, 11], v: [1.5, 11], l: [4, 11], r: [4, 10], s: [2, 12], t: [2.5, 11], " ": [0.5, 11] };
const REPOS = [0, 12];
let forme = [...REPOS], cible = REPOS, texte = "", position = 0, dernier = 0;
let clin = 1, prochainClin = 2000, regard = [0, 0], penche = 0;

function dessinerBouche([o, l]) {
  const x = 200, y = 128, s = 2.4;
  const g = x - l, d = x + l;
  levres.setAttribute("d", `M${g} ${y - s}Q${x - 4} ${y - 4 - o * 0.3} ${x} ${y - 2.5 - o * 0.3}Q${x + 4} ${y - 4 - o * 0.3} ${d} ${y - s}Q${x} ${y + 8 + o * 1.9} ${g} ${y - s}Z`);
  interieur.setAttribute("d", `M${g + 2} ${y - s + 0.4}Q${x} ${y + 1.6 - o * 0.3} ${d - 2} ${y - s + 0.4}Q${x} ${y + 2.6 + o * 1.8} ${g + 2} ${y - s + 0.4}Z`);
  dents.setAttribute("d", o > 2 ? `M${g + 4} ${y - 1.4}Q${x} ${y + 1.4 - o * 0.3} ${d - 4} ${y - 1.4}Q${x} ${y + 3 + o * 0.35} ${g + 4} ${y - 1.4}Z` : "");
}

function image(t) {
  requestAnimationFrame(image);
  if (svg.getClientRects().length === 0) return;
  const dt = Math.min(60, t - dernier);
  dernier = t;
  const etat = svg.dataset.etat;

  if (texte) {
    position += dt * 0.0145;
    const lettre = texte[Math.floor(position)];
    if (lettre === undefined) texte = "";
    cible = lettre ? FORMES[lettre] || [3, 11] : REPOS;
  } else cible = REPOS;
  forme = forme.map((v, i) => v + (cible[i] - v) * Math.min(1, dt / 55));
  dessinerBouche(forme);

  prochainClin -= dt;
  if (prochainClin < 0) prochainClin = 2200 + Math.random() * 3200;
  clin += ((prochainClin < 130 ? 0.08 : 1) - clin) * Math.min(1, dt / 35);
  yeux.style.transform = `scaleY(${clin.toFixed(3)})`;

  const vise = etat === "reflexion" ? [2.6, -2.4] : [Math.sin(t / 2600) * 0.9, 0];
  regard = regard.map((v, i) => v + (vise[i] - v) * Math.min(1, dt / 160));
  pupilles.style.transform = `translate(${regard[0].toFixed(2)}px, ${regard[1].toFixed(2)}px)`;

  const calme = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const angle = calme ? 0 : etat === "ecoute" ? 3.2 : etat === "reflexion" ? -2.6 : etat === "parle" ? Math.sin(t / 420) * 1.5 + Math.sin(t / 970) : Math.sin(t / 1900) * 0.9;
  penche += (angle - penche) * Math.min(1, dt / 220);
  tete.style.transform = `rotate(${penche.toFixed(2)}deg) translateY(${calme ? 0 : (Math.sin(t / 1500) * 0.8).toFixed(2)}px)`;
}
dessinerBouche(REPOS);
requestAnimationFrame(image);

export const dessin = {
  etat(e) { svg.dataset.etat = e; },
  lire(t) { texte = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); position = 0; },
  recaler(i) { if (texte) position = i; },
  taire() { texte = ""; }
};
