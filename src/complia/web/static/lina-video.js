// Vidéo réaliste de Lina. Les clés restent sur le serveur (avatar.py) : ici, on ne reçoit qu'un jeton temporaire.
// Si la vidéo est indisponible (pas de clé, limite atteinte, coupure), lina.js continue avec le dessin.
import { SERVEUR } from "./adresse.js";

const $ = (id) => document.getElementById(id);
const image = $("video"), son = $("son"), scene = $("scene");
let client = null, billet = "";
let essai = 0, parole = 0; // changent à chaque arrêt : les réponses en retard sont ignorées
let parle = false, aParle = false, finDuSon = 0;

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const limite = (promesse, ms) => Promise.race([promesse, attendre(ms).then(() => { throw new Error("Trop long"); })]);

function arreter() {
  essai++;
  parole++;
  parle = false;
  finDuSon = 0;
  scene.classList.remove("en-video", "photo");
  $("reste").textContent = "Sans vidéo";
  const c = client;
  client = null;
  c?.stop().catch(() => {});
  image.srcObject = null;
  son.srcObject = null;
}

// Affiche le temps restant. La vidéo peut se figer sans prévenir : après 6 secondes sans image, on l'arrête.
function surveiller(c, duree) {
  const fin = Date.now() + duree * 1000;
  let images = -1, derniereImage = Date.now();
  const seconde = () => {
    if (client !== c) return clearInterval(minuterie);
    const s = Math.max(0, Math.round((fin - Date.now()) / 1000));
    $("reste").textContent = `Reste ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    const recues = image.getVideoPlaybackQuality().totalVideoFrames; // compte aussi quand la fenêtre est masquée
    if (document.hidden || recues !== images) { images = recues; derniereImage = Date.now(); }
    else if (Date.now() - derniereImage > 6000) arreter();
  };
  const minuterie = setInterval(seconde, 1000);
  seconde();
}

// Renvoie true quand le visage est à l'écran, false s'il faut garder le dessin.
async function demarrer() {
  arreter();
  const moi = essai;
  let c = null;
  if (document.body.dataset.ouverture === "photo") scene.classList.add("photo"); // photo pendant la connexion
  $("reste").textContent = "";
  const ouvrir = async () => {
    const reponse = await fetch(`${SERVEUR}api/lina/session`, { method: "POST" });
    if (!reponse.ok) throw new Error((await reponse.json().catch(() => ({}))).detail ?? `Erreur ${reponse.status}`);
    const session = await reponse.json();
    const { SimliClient, LogLevel } = await import("./simli.js");
    if (moi !== essai) return false;
    c = new SimliClient(session.jeton, image, son, null, LogLevel.CRITICAL);
    const perdue = () => { if (client === c) arreter(); };
    c.on("stop", perdue);
    c.on("error", perdue);
    c.on("speaking", () => { parle = aParle = true; });
    c.on("silent", () => { parle = false; });
    await c.start();
    if (moi !== essai) return false;
    // Le navigateur peut refuser le son : mieux vaut alors le dessin qu'une vidéo muette.
    await Promise.race([son.play(), attendre(1000)]).catch((e) => { if (e.name === "NotAllowedError") throw e; });
    if (moi !== essai) return false;
    billet = session.billet;
    client = c;
    scene.classList.remove("photo");
    scene.classList.add("en-video");
    surveiller(c, session.duree);
    return true;
  };
  let ok = false;
  try { ok = await limite(ouvrir(), 15000); } catch (e) { console.info("Lina en dessin :", e.message ?? e); }
  if (!ok) {
    if (moi === essai) arreter();
    c?.stop().catch(() => {});
  }
  return ok;
}

async function chercherSon(texte) {
  try {
    const r = await fetch(`${SERVEUR}api/lina/voix`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ billet, texte }), signal: AbortSignal.timeout(15000),
    });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { return null; }
}

// Dit les phrases et renvoie combien ont été dites jusqu'au bout. `auDebut(n)` : la phrase n commence.
async function dire(phrases, auDebut) {
  const moi = ++parole, c = client;
  const sons = phrases.map(chercherSon);
  const debuts = [], fins = [];
  let premier = 0, annoncee = -1;
  aParle = parle;
  finDuSon = 0;
  const perdu = () => client !== c || moi !== parole;
  const dites = () => fins.filter((f) => f <= Date.now()).length;
  const suivre = () => {
    const n = debuts.filter((d) => d <= Date.now()).length - 1;
    if (n > annoncee) auDebut(annoncee = n);
  };
  const horloge = setInterval(() => { if (!perdu()) suivre(); }, 100);
  // Attend la fin du son déjà envoyé. Renvoie false si la vidéo est perdue ou la parole coupée.
  const finir = async () => {
    while (fins.length) {
      if (perdu()) return false;
      const t = Date.now();
      // Simli a reçu le son mais ne dit rien : la voix du navigateur reprendra tout le texte.
      if (!aParle && t - premier > 5000) { fins.length = 0; return false; }
      if (aParle && t > finDuSon + 300 && (!parle || t > finDuSon + 2500)) return true;
      await attendre(60);
    }
    return true;
  };
  try {
    for (const attendu of sons) {
      const pcm = await attendu;
      if (perdu()) return dites();
      if (!pcm?.length) { await finir(); return dites(); }
      try { for (let i = 0; i < pcm.length; i += 6000) c.sendAudioData(pcm.slice(i, i + 6000)); } catch { return dites(); }
      premier ||= Date.now();
      debuts.push(Math.max(Date.now(), finDuSon));
      finDuSon = debuts.at(-1) + pcm.length / 32; // 16 000 points de 2 octets par seconde
      fins.push(finDuSon);
      suivre();
    }
    return (await finir()) ? phrases.length : dites();
  } finally { clearInterval(horloge); }
}

export const video = {
  get active() { return client !== null; },
  demarrer, dire, arreter,
  couper() {
    parole++;
    if (client && finDuSon > Date.now()) { try { client.ClearBuffer(); } catch { /* connexion déjà fermée */ } }
    finDuSon = 0;
  },
};
