// Tocata — capas e "forma de onda" geradas da própria música (cores das notas mais longas e contorno da melodia)
import { PC_COLORS } from './music.js';

const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
function pcsOf(song) {
  if (song?.summary?.pcs?.length) return song.summary.pcs;
  const h = hash(song?.title || 'Tocata');
  return [h % 12, (h >> 5) % 12, (h >> 10) % 12];
}
export function coverSVG(song, cls = 'cover') {
  const pcs = pcsOf(song), c = i => PC_COLORS[pcs[i % pcs.length]];
  const ct = song?.summary?.contour || [];
  const lvl = k => { const seg = ct.slice(k * 16, k * 16 + 16).filter(v => v > 0); return seg.length ? seg.reduce((a, b) => a + b, 0) / seg.length : 0.45 + ((hash(song?.title) >> (k * 3)) % 5) / 10; };
  const bars = [0, 1, 2].map(k => { const h = 6 + Math.round(lvl(k) * 18); return `<rect x="${7 + k * 10}" y="${27 - h}" width="6" height="${h}" rx="3" fill="${c(k)}"/>`; }).join('');
  return `<svg viewBox="0 0 40 40" class="${cls}" aria-hidden="true"><rect width="40" height="40" rx="7" fill="#211a3d"/><rect width="40" height="40" rx="7" fill="${c(0)}" opacity=".16"/>${bars}<rect x="5" y="30" width="30" height="2.5" rx="1.25" fill="#fff" opacity=".9"/></svg>`;
}
// Capa da playlist: mosaico 2×2 com as quatro primeiras músicas (como nos apps de streaming)
export function mosaic(songs) {
  const s = songs.filter(Boolean).slice(0, 4);
  if (s.length < 4) return { one: true, html: coverSVG(s[0] || { title: 'Tocata' }, '') };
  return { one: false, html: s.map(x => coverSVG(x, '')).join('') };
}
export function waveSVG(contour) {
  const v = contour && contour.length ? contour : new Array(48).fill(0);
  const bars = v.map((x, i) => { const h = x > 0 ? Math.max(3, Math.round(x * 30)) : 2; return `<rect x="${i * 3}" y="${(34 - h) / 2}" width="2" height="${h}" rx="1"/>`; }).join('');
  return `<svg viewBox="0 0 144 34" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
}
