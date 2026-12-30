// Markdown -> HTML. Tout le texte est échappé avant d'ajouter des balises.
const echapper = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// [2], [1, 3] ou [2-4] deviennent des boutons, si l'extrait existe vraiment.
function citations(html, nbSources) {
  return html.replace(/\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/g, (brut, corps) => {
    const nums = corps.split(/\s*[,;]\s*/).flatMap((p) => {
      const [a, b] = p.split(/\s*[–-]\s*/).map(Number);
      return b > a && b - a < 20 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
    });
    if (!nums.every((n) => n >= 1 && n <= nbSources)) return brut;
    return nums.map((n) => `<button type="button" class="cite" data-n="${n}" aria-label="Voir l'extrait ${n}">${n}</button>`).join("");
  });
}

export function enLigne(texte, nbSources = 0) {
  const codes = [];
  let h = echapper(texte).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  h = h
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return citations(h, nbSources).replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

const PUCE = /^(\s*)([-*•–]|\d+[.)])\s+(.*)$/;
const cellules = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function markdown(texte, nbSources = 0) {
  const lignes = texte.replace(/\r/g, "").split("\n");
  const inl = (t) => enLigne(t, nbSources);
  let html = "", para = [];
  const pile = []; // listes ouvertes : { retrait, tag }
  const finPara = () => { if (para.length) html += `<p>${para.map(inl).join("<br>")}</p>`; para = []; };
  const fermer = (jusqua = -1) => { while (pile.length && pile.at(-1).retrait > jusqua) html += `</li></${pile.pop().tag}>`; };

  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (!l.trim()) { finPara(); continue; }

    const titre = l.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/);
    if (titre) {
      finPara(); fermer();
      const n = Math.min(titre[1].length + 1, 4);
      html += `<h${n}>${inl(titre[2])}</h${n}>`;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { finPara(); fermer(); html += "<hr>"; continue; }

    if (l.includes("|") && /^\s*\|?\s*:?-{2,}.*\|/.test(lignes[i + 1] ?? "")) {
      finPara(); fermer();
      const entete = cellules(l);
      let corps = "";
      for (i += 2; i < lignes.length && lignes[i].includes("|"); i++) {
        const c = cellules(lignes[i]);
        corps += `<tr>${entete.map((_, k) => `<td>${inl(c[k] ?? "")}</td>`).join("")}</tr>`;
      }
      i--;
      html += `<div class="cadre-tableau"><table><thead><tr>${entete.map((c) => `<th scope="col">${inl(c)}</th>`).join("")}</tr></thead><tbody>${corps}</tbody></table></div>`;
      continue;
    }

    const p = l.match(PUCE);
    if (p) {
      finPara();
      p[3] = p[3].replace(/^\[[ xX]\]\s+/, ""); // case à cocher Markdown
      const retrait = p[1].replace(/\t/g, "    ").length;
      const numero = /\d/.test(p[2]);
      // « 1. Niveau de risque » suivi de puces est un titre de partie, pas un élément de liste.
      if (numero && retrait === 0 && p[3].length < 110) {
        const suite = lignes.slice(i + 1).find((x) => x.trim());
        const s = suite?.match(PUCE);
        if (s && !/\d/.test(s[2])) {
          fermer();
          html += `<h3>${inl(`${p[2]} ${p[3].replace(/^\*\*(.+)\*\*$/, "$1")}`)}</h3>`;
          continue;
        }
      }
      const tag = numero ? "ol" : "ul";
      fermer(retrait);
      const haut = pile.at(-1);
      if (haut && haut.retrait === retrait && haut.tag === tag) html += "</li><li>";
      else {
        if (haut && haut.retrait === retrait) html += `</li></${pile.pop().tag}>`;
        html += numero ? `<ol start="${parseInt(p[2], 10)}"><li>` : "<ul><li>";
        pile.push({ retrait, tag });
      }
      html += inl(p[3]);
      continue;
    }
    if (pile.length && /^\s+/.test(l)) { html += `<br>${inl(l.trim())}`; continue; }
    fermer();
    para.push(l.trim());
  }
  finPara(); fermer();
  return html;
}
