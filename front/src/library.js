// Tocata — biblioteca de músicas e playlists. Dois armazenamentos com a mesma interface:
// LocalLibrary (protótipo/sem conta: localStorage deste navegador) e ServerLibrary (tocata.m3d.pro: SQLite no servidor).
import { parseTocata, summarize, toTocata, diagnosticar } from './music.js';
import { parseMusicXML } from './importers.js';
import { DEMOS } from './demos.js';

export const DEMO = 'demo:';
const now = () => new Date().toISOString();

// Música → { id, title, composer, origin, kind: 'mine'|'class'|'demo', summary, pages, importId, review, createdAt }
export function analyse(text) {
  if (/^\s*</.test(text)) { const sc = parseMusicXML(text); text = toTocata(sc); }
  const { score, errors } = parseTocata(text);
  return { text, score, errors, summary: score.parts.some(p => p.notes.length) ? { ...summarize(score, errors), pontos: diagnosticar(text).length } : null };
}
const demoSongs = (() => {
  let cache = null;
  return () => cache || (cache = DEMOS.map(d => {
    const a = analyse(d.text);
    return { id: DEMO + d.id, title: d.title, composer: d.composer, origin: '', kind: 'demo', summary: a.summary, pages: '', importId: null, review: 0, createdAt: '', text: d.text };
  }));
})();

// ---------- local ----------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('tocata.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return mem.has(k) ? mem.get(k) : d; } },
  set(k, v) { try { localStorage.setItem('tocata.' + k, JSON.stringify(v)); } catch (e) { mem.set(k, v); } }
};
const mem = new Map();
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export class LocalLibrary {
  constructor() { this.kind = 'local'; }
  _songs() { return LS.get('lib.songs', []); }
  _pls() { return LS.get('lib.playlists', []); }
  async list() {
    const mine = this._songs().map(s => ({ ...s, kind: 'mine', text: undefined }));
    return { songs: [...mine, ...demoSongs()], playlists: this._pls().map(p => ({ ...p, items: p.items.slice() })) };
  }
  async getText(id) {
    if (id.startsWith(DEMO)) return demoSongs().find(s => s.id === id)?.text || '';
    return this._songs().find(s => s.id === id)?.text || '';
  }
  async add({ title, composer, text, origin = '', pages = '', importId = null, verificada = null }) {
    const a = analyse(text);
    if (!a.summary) throw new Error('Nenhuma nota encontrada.');
    const s = { id: uid('l'), title: title || a.score.title, composer: composer ?? a.score.composer, origin, text: a.text, summary: a.summary, pages: pages || a.score.pages || '', importId, review: a.errors.length, createdAt: now(), verificada: verificada === false ? 0 : verificada ? 1 : null };
    const all = this._songs(); all.unshift(s); LS.set('lib.songs', all);
    return { ...s, kind: 'mine' };
  }
  async update(id, { text, title, verificada }) {
    const all = this._songs(), s = all.find(x => x.id === id);
    if (!s) throw new Error('Música não encontrada.');
    if (verificada != null) { s.verificada = verificada ? 1 : 0; s.verificadaEm = verificada ? now() : null; }
    if (text == null) { LS.set('lib.songs', all); return { ...s, kind: 'mine' }; }
    const a = analyse(text);
    if (!a.summary) throw new Error('Nenhuma nota encontrada.');
    Object.assign(s, { text: a.text, title: title || a.score.title || s.title, composer: a.score.composer || s.composer, summary: a.summary, review: a.errors.length, pages: a.score.pages || s.pages });
    LS.set('lib.songs', all);
    return { ...s, kind: 'mine' };
  }
  async remove(id) {
    LS.set('lib.songs', this._songs().filter(s => s.id !== id));
    LS.set('lib.playlists', this._pls().map(p => ({ ...p, items: p.items.filter(i => i !== id) })));
  }
  async createPlaylist(name, items = []) { const p = { id: uid('p'), name, items }; LS.set('lib.playlists', [...this._pls(), p]); return p; }
  async savePlaylist(id, { name, items }) {
    const all = this._pls(), p = all.find(x => x.id === id);
    if (!p) throw new Error('Playlist não encontrada.');
    if (name != null) p.name = name;
    if (items != null) p.items = [...new Set(items)];
    LS.set('lib.playlists', all); return p;
  }
  async deletePlaylist(id) { LS.set('lib.playlists', this._pls().filter(p => p.id !== id)); }
  // ações em lote: excluir | etiquetar | desetiquetar (pastas)
  async bulk(acao, ids, etiquetas = []) {
    const set = new Set(ids), et = limpaEt(etiquetas);
    if (acao === 'excluir') {
      const n = this._songs().filter(s => set.has(s.id)).length;
      LS.set('lib.songs', this._songs().filter(s => !set.has(s.id)));
      LS.set('lib.playlists', this._pls().map(p => ({ ...p, items: p.items.filter(i => !set.has(i)) })));
      return { afetadas: n };
    }
    const all = this._songs(); let n = 0;
    for (const s of all) if (set.has(s.id)) {
      n++; const at = s.tags || [];
      s.tags = acao === 'etiquetar' ? limpaEt([...at, ...et]) : at.filter(x => !et.some(e => e.toLowerCase() === x.toLowerCase()));
    }
    LS.set('lib.songs', all); return { afetadas: n };
  }
}
const limpaEt = a => [...new Set(a.map(x => String(x || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 12);

// ---------- servidor ----------
const BASE = () => window.TOCATA_BASE || './';
async function api(metodo, rota, corpo, extra = {}) {
  const bin = corpo instanceof Blob;
  let r;
  try { r = await fetch(BASE() + rota, { method: metodo, credentials: 'same-origin', headers: { 'X-Tocata': '1', ...(corpo && !bin ? { 'Content-Type': 'application/json' } : {}), ...extra }, body: corpo ? (bin ? corpo : JSON.stringify(corpo)) : undefined }); }
  catch (e) { throw Object.assign(new Error('Sem conexão com o servidor.'), { status: 0, passageiro: true }); }
  const j = await r.json().catch(() => ({}));
  // 502/503/504 sem corpo do Tocata: o servidor está reiniciando (atualização) ou fora do ar por instantes
  if (!r.ok) throw Object.assign(new Error(j.erro || ([502, 503, 504].includes(r.status) ? 'O servidor está reiniciando (atualização). Tente de novo em um minuto.' : `Erro ${r.status}`)), { status: r.status, passageiro: !j.erro && [502, 503, 504].includes(r.status) });
  return j;
}
const fromRow = (p, kind) => ({ id: String(p.id), title: p.titulo, composer: p.compositor || '', origin: p.origem || '', kind, summary: p.resumo, pages: p.paginas || '', importId: p.importacao_id || null, review: p.revisar || 0, createdAt: p.criado_em, classe: p.turma || '', tags: kind === 'mine' ? (p.etiquetas || []) : [], verificada: p.verificada ?? null, verificadaEm: p.verificada_em || null });

export class ServerLibrary {
  constructor() { this.kind = 'server'; }
  async list() {
    const [ps, pls] = await Promise.all([api('GET', 'api/partituras'), api('GET', 'api/playlists')]);
    return {
      songs: [...ps.minhas.map(p => fromRow(p, 'mine')), ...ps.da_turma.map(p => fromRow(p, 'class')), ...demoSongs()],
      playlists: pls.playlists.map(p => ({ id: String(p.id), name: p.nome, items: p.itens }))
    };
  }
  async getText(id) {
    if (id.startsWith(DEMO)) return demoSongs().find(s => s.id === id)?.text || '';
    let tx = (await api('GET', `api/partituras/${id}`)).texto;
    if (/^\s*</.test(tx)) tx = analyse(tx).text; // MusicXML vindo de um serviço OMR externo
    return tx;
  }
  async add({ title, composer, text, origin = '', pages = '', verificada = null }) {
    const r = await api('POST', 'api/partituras', { titulo: title, compositor: composer, texto: text, origem: origin, paginas: pages, ...(verificada === false ? { verificada: false } : {}) });
    return { id: String(r.id), title: r.titulo, composer: composer || '', origin, kind: 'mine', summary: r.resumo, pages, importId: null, review: r.revisar, createdAt: now(), verificada: verificada === false ? 0 : null };
  }
  async update(id, { text, title, verificada }) {
    const r = await api('PUT', `api/partituras/${id}`, { ...(text != null ? { texto: text } : {}), ...(title ? { titulo: title } : {}), ...(verificada != null ? { verificada: !!verificada } : {}) });
    return { id, title: r.titulo, summary: r.resumo, review: r.revisar, verificada: r.verificada };
  }
  async remove(id) { await api('DELETE', `api/partituras/${id}`); }
  async bulk(acao, ids, etiquetas = []) { return api('POST', 'api/partituras/lote', { acao, ids: ids.map(Number), etiquetas }); }
  async createPlaylist(name, items = []) { const r = await api('POST', 'api/playlists', { nome: name, itens: items }); return { id: String(r.id), name: r.nome, items: r.itens }; }
  async savePlaylist(id, { name, items }) { const r = await api('PUT', `api/playlists/${id}`, { ...(name != null ? { nome: name } : {}), ...(items != null ? { itens: items } : {}) }); return { id: String(r.id), name: r.nome, items: r.itens }; }
  async deletePlaylist(id) { await api('DELETE', `api/playlists/${id}`); }
  // importações (leitura por IA no servidor, em segundo plano)
  // projeto: { projeto, total, ordem } — arquivos que formam as mesmas músicas (melodia, harmonia…)
  // arquivo grande (mais de 8 MB): vai em pedaços; um pedaço que falha é reenviado sozinho (até 6 vezes), sem perder
  // o que já subiu. aoEnviar({ enviado, total }) acompanha o envio.
  async startImport(file, proj, aoEnviar) {
    const cab = proj ? { 'X-Projeto': proj.projeto, 'X-Projeto-Total': String(proj.total), 'X-Projeto-Ordem': String(proj.ordem) } : {};
    const tipo = file.type || 'application/pdf';
    if (file.size <= 8 * 1024 * 1024) return api('POST', 'api/importacoes', file, { 'Content-Type': tipo, 'X-Arquivo': encodeURIComponent(file.name || 'partitura.pdf'), ...cab });
    const { token, pedaco } = await api('POST', 'api/envios', { nome: file.name || 'partitura.pdf', tipo, tamanho: file.size });
    const partes = Math.ceil(file.size / pedaco);
    for (let n = 0; n < partes; n++) {
      for (let tent = 0; ; tent++) {
        try { await api('PUT', `api/envios/${token}/${n}`, file.slice(n * pedaco, Math.min(file.size, (n + 1) * pedaco)), { 'Content-Type': 'application/octet-stream' }); break; }
        catch (e) { if (tent >= 5 || (e.status && !e.passageiro && e.status !== 409)) throw e; await new Promise(ok => setTimeout(ok, 1500 * (tent + 1))); }
      }
      aoEnviar?.({ enviado: Math.min(file.size, (n + 1) * pedaco), total: file.size });
    }
    return api('POST', `api/envios/${token}/fim`, null, cab);
  }
  async continueImport(id) { return api('POST', `api/importacoes/${id}/continuar`); }
  async importStatus(id) { return api('GET', `api/importacoes/${id}`); }
  // passo a passo da leitura (eventos depois do id "desde") e as últimas importações
  async importEvents(id, desde = 0) { return api('GET', `api/importacoes/${id}/eventos?desde=${desde}`); }
  async listImports() { return (await api('GET', 'api/importacoes')).importacoes; }
  async pendingImports() { return (await api('GET', 'api/importacoes')).importacoes.filter(i => i.status === 'na_fila' || i.status === 'lendo'); }
  async rereadImport(id) { return api('POST', `api/importacoes/${id}/reler`); }
  async deleteImportSongs(id) { return api('DELETE', `api/importacoes/${id}/partituras`); }
  originalUrl(importId) { return BASE() + `api/importacoes/${importId}/arquivo`; }
}
