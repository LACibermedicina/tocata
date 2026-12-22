// Tocata — Biblioteca: anexar partituras (transcrição automática; um PDF pode virar várias músicas), lista de músicas
// em estilo playlist (Deezer/SoundCloud), playlists do usuário, revisão da transcrição e o player fixo.
import { parseTocata, splitPieces, toTocata, detectarFormacao, adaptar, parteDaMelodia, midiName, CLEF_SYMBOL, fundir, diagnosticar, aplicarEdicoes, tokensDoTexto } from './music.js';
import { INSTRUMENTS, INSTRUMENT_ORDER } from './instruments.js';
import { parseMusicXML, parseMXL, parseMIDI } from './importers.js';
import { pdfToImages, imageFileToPage, detectOMR, transcribePages } from './omr.js';
import { DEMO } from './library.js';
import { coverSVG, mosaic, waveSVG } from './covers.js';
import { t, getLang } from './i18n.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ICON = {
  play: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/></svg>',
  ok: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" fill="var(--good)"/></svg>',
  folder: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor"/></svg>',
  err: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2 1 21h22zm1 15h-2v-2h2zm0-4h-2V9h2z" fill="var(--bad)"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1 14H9V8h2zm4 0h-2V8h2z" fill="var(--accent)"/></svg>'
};
const FIXED = ['all', 'class', 'demos'];

export function createLibraryUI(app) {
  const L = { lib: null, songs: new Map(), texts: new Map(), playlists: [], view: 'all', q: '', jobs: new Map(), pages: new Map(), queue: [], qi: -1, shuffle: false, repeat: 'off', provider: undefined, currentId: null, seeking: false, seq: 0, selecting: false, sel: new Set(), lastSel: null };

  // ---------- dados ----------
  const byKind = k => [...L.songs.values()].filter(s => s.kind === k);
  const userPl = id => L.playlists.find(p => p.id === id);
  function viewSongs(view = L.view, q = L.q) {
    let arr;
    if (view === 'all') arr = byKind('mine');
    else if (view === 'class') arr = byKind('class');
    else if (view === 'demos') arr = byKind('demo');
    else if (view.startsWith('tag:')) { const tg = view.slice(4); arr = byKind('mine').filter(s => s.tags?.includes(tg)); }
    else arr = (userPl(view)?.items || []).map(id => L.songs.get(id)).filter(Boolean);
    const nq = norm(q).trim();
    return nq ? arr.filter(s => norm(`${s.title} ${s.composer} ${s.origin}`).includes(nq)) : arr;
  }
  // pastas = etiquetas das próprias músicas (uma música pode estar em várias)
  const allTags = () => { const m = new Map(); for (const s of byKind('mine')) for (const g of s.tags || []) m.set(g, (m.get(g) || 0) + 1); return [...m].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })); };
  const viewName = v => v === 'all' ? t('myMusic') : v === 'class' ? t('classMusic') : v === 'demos' ? t('exPlaylist') : v.startsWith('tag:') ? v.slice(4) : (userPl(v)?.name || '');
  const validView = v => (v === 'class' ? byKind('class').length > 0 : FIXED.includes(v)) || !!userPl(v) || (v.startsWith('tag:') && allTags().some(([g]) => g === v.slice(4)));
  async function getText(id) {
    const s = L.songs.get(id);
    if (s?.text) return s.text;
    if (!L.texts.has(id)) L.texts.set(id, await L.lib.getText(id));
    return L.texts.get(id);
  }
  async function refresh() {
    const { songs, playlists } = await L.lib.list();
    L.songs = new Map(songs.map(s => [s.id, s]));
    L.playlists = playlists;
    if (!validView(L.view)) L.view = byKind('mine').length ? 'all' : 'demos';
    renderAll();
  }

  // ---------- desenho ----------
  function renderAll() { renderSide(); renderHead(); renderTracks(); renderJobs(); renderPlayerSong(); }
  function renderSide() {
    const entries = [['all', byKind('mine')], ...(byKind('class').length ? [['class', byKind('class')]] : []), ['demos', byKind('demo')], ...L.playlists.map(p => [p.id, viewSongs(p.id, '')])];
    $('#pl-list').innerHTML = entries.map(([id, songs]) => {
      const mz = mosaic(songs);
      return `<li><button data-view="${esc(id)}" aria-current="${id === L.view}"><span class="pl-ico${mz.one ? ' one' : ''}" aria-hidden="true">${mz.html}</span><span><b>${esc(viewName(id))}</b><small>${esc(t('nSongs', { n: songs.length }))}</small></span></button></li>`;
    }).join('') + (allTags().length ? `<li class="pl-sec" role="presentation">${esc(t('folders'))}</li>` + allTags().map(([g, n]) => `<li><button data-view="${esc('tag:' + g)}" aria-current="${'tag:' + g === L.view}"><span class="pl-ico fold" aria-hidden="true">${ICON.folder}</span><span><b>${esc(g)}</b><small>${esc(t('nSongs', { n }))}</small></span></button></li>`).join('') : '');
  }
  function renderHead() {
    $('#pl-imports').hidden = L.lib?.kind !== 'server';
    const all = viewSongs(L.view, '');
    const mz = mosaic(all);
    const cv = $('#pl-cover'); cv.className = 'pl-cover' + (mz.one ? ' one' : ''); cv.innerHTML = mz.html;
    $('#pl-kind').textContent = FIXED.includes(L.view) ? t('kindLibrary') : L.view.startsWith('tag:') ? t('kindFolder') : t('kindPlaylist');
    $('#pl-name').textContent = viewName(L.view);
    const secs = all.reduce((a, s) => a + (s.summary?.secs || 0), 0);
    $('#pl-meta').textContent = !all.length ? t('nSongs', { n: 0 }) : `${t('nSongs', { n: all.length })} · ${secs >= 3600 ? Math.floor(secs / 3600) + ' h ' + Math.round((secs % 3600) / 60) + ' min' : Math.max(1, Math.round(secs / 60)) + ' min'}`;
    $('#pl-play').disabled = !all.length; $('#pl-shuffle').disabled = !all.length;
    $('#pl-more').hidden = !userPl(L.view);
    $('#q').placeholder = t('searchPh');
  }
  function chipsOf(s) {
    const c = [];
    if (s.verificada === 0) c.push(`<span class="chip warn" title="${esc(t('unverifiedHint'))}">${esc(t('unverified'))}${s.summary?.pontos ? ' · ' + esc(t('nPoints', { n: s.summary.pontos })) : ''}</span>`);
    else if (s.review > 0) c.push(`<span class="chip warn">${esc(t('needsReview'))}</span>`);
    if (s.verificada === 1) c.push(`<span class="chip ok" title="${esc(t('verifiedOn', { d: s.verificadaEm ? new Date(s.verificadaEm).toLocaleDateString() : '' }))}">✓ ${esc(t('verified'))}</span>`);
    if (s.summary?.formacao) c.push(`<span class="chip" title="${esc(t('writtenFor', { f: s.summary.formacao }))}">${esc(s.summary.formacao)}${s.summary.claves?.length ? ' ' + s.summary.claves.map(c => CLEF_SYMBOL[c] || '').join('') : ''}</span>`);
    for (const g of s.tags || []) c.push(`<span class="chip tag">${esc(g)}</span>`);
    if (s.kind === 'demo') c.push(`<span class="chip">${esc(t('demoChip'))}</span>`);
    if (s.kind === 'class' && s.classe) c.push(`<span class="chip">${esc(s.classe)}</span>`);
    if (s.origin) c.push(`<span class="chip">${esc(s.origin)}${s.pages ? ' · ' + esc(t('pageShort', { p: s.pages })) : ''}</span>`);
    return c.join('');
  }
  function renderTracks(fresh = []) {
    const list = viewSongs();
    const el = $('#tracks');
    el.setAttribute('aria-label', viewName(L.view));
    el.classList.toggle('selecting', L.selecting);
    el.innerHTML = list.map((s, i) => `<li class="trk${fresh.includes(s.id) ? ' fresh' : ''}${L.sel.has(s.id) ? ' marcada' : ''}" data-id="${esc(s.id)}" aria-current="${s.id === L.currentId}">
      <span class="t-num"><input type="checkbox" class="t-chk" ${L.sel.has(s.id) ? 'checked' : ''} aria-label="${esc(t('selectX', { t: s.title }))}"${L.selecting ? '' : ' tabindex="-1"'}><span class="n">${i + 1}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span><button class="t-play" aria-label="${esc(t('playX', { t: s.title }))}">${ICON.play}</button></span>
      ${coverSVG(s)}
      <span class="t-main"><button class="t-title">${esc(s.title)}</button><span class="t-sub">${chipsOf(s)}${esc(s.composer || '')}</span></span>
      <button class="wave" tabindex="-1" aria-label="${esc(t('seekX', { t: s.title }))}"><span class="w0">${waveSVG(s.summary?.contour)}</span><span class="w1">${waveSVG(s.summary?.contour)}</span></button>
      <span class="t-dur">${s.summary ? fmt(s.summary.secs) : '–'}</span>
      <span class="t-acts"><button class="ghost sm t-prac">${esc(t('practiceThis'))}</button><button class="ic-sm t-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('moreFor', { t: s.title }))}">${ICON.more}</button></span></li>`).join('');
    const empty = $('#tracks-empty');
    empty.hidden = list.length > 0;
    empty.textContent = L.q ? t('emptySearch') : L.view === 'all' ? t('emptyMine') : t('emptyPl');
    $('.thead').hidden = !list.length;
    renderSel();
    tick(true);
  }
  // ---------- seleção múltipla ----------
  function renderSel() {
    const bar = $('#selbar'); if (!bar) return;
    $('#pl-select').setAttribute('aria-label', L.selecting ? t('selectDone') : t('select'));
    $('#pl-select').setAttribute('aria-pressed', String(L.selecting));
    bar.hidden = !L.selecting;
    if (!L.selecting) return;
    const ids = [...L.sel], mine = ids.filter(id => L.songs.get(id)?.kind === 'mine'), vis = viewSongs();
    const pl = userPl(L.view), n = ids.length, dis = c => c ? '' : ' disabled';
    bar.innerHTML = `<b role="status">${esc(t('nSelected', { n }))}</b>
      <button class="ghost sm" data-s="all"${dis(vis.length && vis.some(x => !L.sel.has(x.id)))}>${esc(t('selectAll', { n: vis.length }))}</button>
      <button class="ghost sm" data-s="none"${dis(n)}>${esc(t('selectNone'))}</button>
      <span class="sep" aria-hidden="true"></span>
      <button class="ghost sm" data-s="pl" aria-haspopup="menu"${dis(n)}>${esc(t('addToPl'))}</button>
      ${L.lib?.bulk ? `<button class="ghost sm" data-s="tag"${dis(mine.length)}>${esc(t('selTag'))}</button>` : ''}
      <button class="ghost sm" data-s="merge"${dis(n >= 2)}>${esc(t('selMerge'))}</button>
      ${pl ? `<button class="ghost sm" data-s="rmpl"${dis(n)}>${esc(t('removeFromPl'))}</button>` : ''}
      ${L.lib?.bulk ? `<button class="ghost sm danger" data-s="del"${dis(mine.length)}>${esc(t('selDel', { n: mine.length }))}</button>` : ''}`;
  }
  function setSelecting(on) { L.selecting = on; if (!on) { L.sel.clear(); L.lastSel = null; } renderTracks(); }
  function toggleSel(id, range) {
    const vis = viewSongs().map(s => s.id);
    if (range && L.lastSel && vis.includes(L.lastSel)) {
      const [a, b] = [vis.indexOf(L.lastSel), vis.indexOf(id)].sort((x, y) => x - y);
      vis.slice(a, b + 1).forEach(x => L.sel.add(x));
    } else if (L.sel.has(id)) L.sel.delete(id); else L.sel.add(id);
    L.lastSel = id;
    document.querySelectorAll('.trk').forEach(li => { const on = L.sel.has(li.dataset.id); li.classList.toggle('marcada', on); li.querySelector('.t-chk').checked = on; });
    renderSel();
  }
  async function selAction(acao, btn) {
    const ids = [...L.sel], mine = ids.filter(id => L.songs.get(id)?.kind === 'mine');
    if (acao === 'all') { viewSongs().forEach(x => L.sel.add(x.id)); return renderTracks(); }
    if (acao === 'none') { L.sel.clear(); return renderTracks(); }
    if (acao === 'pl') return openMenu(btn, [{ head: t('addToPl') }, ...L.playlists.map(p => ({ label: p.name, action: async () => { await L.lib.savePlaylist(p.id, { items: [...p.items, ...ids] }); await refresh(); toast(t('addedTo', { t: p.name })); } })), ...(L.playlists.length ? ['-'] : []), { label: t('newPlaylist') + '…', action: () => newPlaylist(ids) }]);
    if (acao === 'rmpl') { const pl = userPl(L.view); await L.lib.savePlaylist(pl.id, { items: pl.items.filter(x => !L.sel.has(x)) }); L.sel.clear(); return refresh(); }
    if (acao === 'tag') return tagDialog(mine);
    if (acao === 'merge') return mergeDialog(ids);
    if (acao === 'del') {
      if (!await confirmBox(t('confirmBulkDelete', { n: mine.length }), t('del'))) return;
      const r = await L.lib.bulk('excluir', mine);
      L.queue = L.queue.filter(x => !mine.includes(x));
      if (mine.includes(L.currentId)) { app.stop(); L.currentId = null; }
      L.sel.clear(); await refresh(); toast(t('bulkDeleted', { n: r.afetadas }));
    }
  }
  // pastas: pôr as músicas numa pasta (nova ou existente) ou tirá-las de uma
  function tagDialog(ids) {
    const songs = ids.map(id => L.songs.get(id)).filter(s => s?.kind === 'mine');
    if (!songs.length) return;
    const tem = [...new Set(songs.flatMap(s => s.tags || []))].sort();
    const m = modal(`<h2>${esc(t('tagsTitle', { n: songs.length }))}</h2>
      <form class="tagf"><label>${esc(t('tagName'))}<input name="g" class="inp" maxlength="40" list="tag-sug" required autocomplete="off" autofocus></label>
      <datalist id="tag-sug">${allTags().map(([g]) => `<option value="${esc(g)}">`).join('')}</datalist>
      ${allTags().length ? `<div class="row tag-sug">${allTags().slice(0, 12).map(([g]) => `<button type="button" class="ghost sm" data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>` : ''}
      <div class="acts"><button type="button" class="ghost" data-x="0">${esc(t('cancel'))}</button><button class="primary">${esc(t('tagAdd'))}</button></div></form>
      ${tem.length ? `<h3>${esc(t('tagsOf'))}</h3><ul class="tag-cur">${tem.map(g => `<li><span class="chip tag">${esc(g)}</span><button type="button" class="ghost sm" data-rm="${esc(g)}">${esc(t('tagRemove'))}</button></li>`).join('')}</ul>` : ''}`);
    const fm = m.box.querySelector('form');
    const feito = async (acao, g) => { await L.lib.bulk(acao, songs.map(s => s.id), [g]); m.close(); await refresh(); toast(acao === 'etiquetar' ? t('tagDone', { n: songs.length, g }) : t('tagRemoved', { n: songs.length, g })); };
    fm.addEventListener('submit', e => { e.preventDefault(); const g = fm.g.value.trim(); if (g) feito('etiquetar', g); });
    m.box.addEventListener('click', e => {
      const b = e.target.closest('[data-g],[data-rm],[data-x]'); if (!b) return;
      if (b.dataset.x) return m.close();
      if (b.dataset.g) { fm.g.value = b.dataset.g; fm.g.focus(); return; }
      feito('desetiquetar', b.dataset.rm);
    });
  }
  // fusão em modo concerto: as músicas escolhidas viram as partes de uma partitura só
  async function mergeDialog(ids) {
    const lang = getLang(), nomeInst = k => INSTRUMENTS[k].name[lang] || INSTRUMENTS[k].name.pt;
    const itens = [];
    for (const id of ids) {
      const s = L.songs.get(id); if (!s) continue;
      const sc = parseTocata(await getText(id)).score; sc.title = s.title;
      if (!sc.parts.some(p => p.notes.length)) continue;
      const f = detectarFormacao(sc);
      itens.push({ id, s, sc, f, inst: INSTRUMENTS[sc.instrument] ? sc.instrument : (f.sugerido || '') });
    }
    if (itens.length < 2) return toast(t('mergeNeedTwo'));
    const m = modal(`<h2>${esc(t('mergeTitle'))}</h2><p class="muted">${esc(t('mergeHint'))}</p>
      <form class="merge"><label>${esc(t('mergeName'))}<input name="titulo" class="inp" maxlength="160" required></label>
      <ol class="merge-list"></ol><p class="muted" role="status" data-av></p>
      <div class="acts"><button type="button" class="ghost" data-x="0">${esc(t('cancel'))}</button><button class="primary">${esc(t('mergeCreate'))}</button></div></form>`, { wide: true });
    const fm = m.box.querySelector('form');
    fm.titulo.value = `${itens[0].s.title.replace(/\s*\([^)]*\)\s*$/, '')} (${t('concert')})`;
    let res = null;
    const calc = () => {
      try { res = fundir(itens.map(x => ({ score: x.sc, instrumento: x.inst || null, rotulo: x.inst ? nomeInst(x.inst).split(' / ')[0] : (x.sc.instrumentation || x.s.title) })), { titulo: fm.titulo.value.trim() }); }
      catch (e) { res = null; m.box.querySelector('[data-av]').textContent = e.message; return; }
      const av = res.avisos.map(a => t('mergeWarn_' + a.tipo, { t: a.titulo }));
      m.box.querySelector('[data-av]').textContent = [t('mergeParts', { n: res.score.parts.length, m: res.score.measures }), ...av].join(' · ');
    };
    const draw = () => {
      m.box.querySelector('.merge-list').innerHTML = itens.map((x, i) => `<li><div><b>${esc(x.s.title)}</b><small class="muted">${esc(x.f.texto)} ${x.f.pautas.map(p => CLEF_SYMBOL[p.clave]).join('')}</small></div>
        <label class="sr-only" for="mi${i}">${esc(t('mergeInst', { t: x.s.title }))}</label>
        <select id="mi${i}" class="inp" data-i="${i}"><option value="">${esc(t('mergeNoInst'))}</option>${INSTRUMENT_ORDER.map(k => `<option value="${k}"${k === x.inst ? ' selected' : ''}>${esc(nomeInst(k))}</option>`).join('')}</select>
        <span class="row"><button type="button" class="ic-sm" data-up="${i}" aria-label="${esc(t('moveUp'))}"${i ? '' : ' disabled'}>↑</button><button type="button" class="ic-sm" data-dn="${i}" aria-label="${esc(t('moveDown'))}"${i < itens.length - 1 ? '' : ' disabled'}>↓</button><button type="button" class="ic-sm" data-rm="${i}" aria-label="${esc(t('mergeRemove', { t: x.s.title }))}"${itens.length > 2 ? '' : ' disabled'}>✕</button></span></li>`).join('');
      calc();
    };
    draw();
    fm.addEventListener('change', e => { const i = e.target.dataset.i; if (i != null) { itens[+i].inst = e.target.value; calc(); } });
    fm.titulo.addEventListener('input', calc);
    m.box.addEventListener('click', e => {
      const b = e.target.closest('[data-up],[data-dn],[data-rm],[data-x]'); if (!b) return;
      if (b.dataset.x) return m.close();
      const i = +(b.dataset.up ?? b.dataset.dn ?? b.dataset.rm);
      if (b.dataset.rm != null) itens.splice(i, 1);
      else { const j = b.dataset.up != null ? i - 1 : i + 1; [itens[i], itens[j]] = [itens[j], itens[i]]; }
      draw(); m.box.querySelector(`[data-${b.dataset.up != null ? 'up' : b.dataset.dn != null ? 'dn' : 'x'}="${b.dataset.up != null ? i - 1 : i + 1}"]`)?.focus();
    });
    fm.addEventListener('submit', async e => {
      e.preventDefault(); calc(); if (!res) return;
      const novo = await L.lib.add({ title: res.score.title, composer: res.score.composer || '', text: toTocata(res.score), origin: t('concert'), ...(itens.some(x => x.s.verificada === 0) ? { verificada: false } : {}) });
      m.close(); setSelecting(false); await refresh();
      toast(t('mergeCreated', { t: novo.title }), { label: t('practiceThis'), fn: () => practiceSong(novo.id) });
    });
  }
  // passo a passo de uma leitura: cada evento com hora, nível e, se houver, detalhes que se expandem
  const hora = q => { try { return new Date(q).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); } catch (e) { return ''; } };
  function passosHTML(evs, abertos, chave) {
    return `<ol class="steps" aria-label="${esc(t('steps', { n: evs.length }))}">${evs.map(e => {
      const aberto = abertos.has(e.id), tem = e.detalhe || e.tecnico;
      return `<li class="n-${esc(e.nivel)}"><span class="st-i" aria-hidden="true"></span><time>${esc(hora(e.quando))}</time><span class="st-t">${esc(e.texto)}</span>${tem ? `<div class="st-d"><button data-${chave}="${esc(String(e.id))}" aria-expanded="${aberto}">${esc(t(aberto ? 'lessDetail' : 'moreDetail'))}</button>${aberto ? `${e.detalhe ? `<pre>${esc(e.detalhe)}</pre>` : ''}${e.tecnico ? `<pre class="tec" aria-label="${esc(t('techDetail'))}">${esc(e.tecnico)}</pre>` : ''}` : ''}</div>` : ''}</li>`;
    }).join('')}</ol>`;
  }
  function renderJobs() {
    const lista = $('#jobs');
    const rolagem = new Map([...lista.querySelectorAll('.steps')].map(o => [o.closest('.job')?.dataset.k, { top: o.scrollTop, fim: o.scrollTop + o.clientHeight >= o.scrollHeight - 30 }]));
    lista.innerHTML = [...L.jobs.values()].map(j => {
      const icon = j.state === 'err' ? ICON.err : j.state === 'ok' ? ICON.ok : j.state === 'pausa' ? ICON.pausa : '<span class="spin" aria-hidden="true"></span>';
      const bar = j.state === 'run' ? `<div class="prog${j.prog == null ? ' ind' : ''}" role="progressbar" aria-label="${esc(t('transcribing', { f: j.name }))}"${j.prog != null ? ` aria-valuenow="${Math.round(j.prog * 100)}" aria-valuemin="0" aria-valuemax="100"` : ''}><i style="width:${j.prog == null ? 35 : Math.round(j.prog * 100)}%"></i></div>` : '';
      const evs = j.eventos || [];
      const etapas = evs.length ? `<button class="ghost sm" data-job="${j.key}" data-a="steps" aria-expanded="${!!j.aberto}">${esc(j.aberto ? t('hideSteps') : t('steps', { n: evs.length }))}</button>` : '';
      const fim = j.state !== 'run';
      const acts = `${etapas}${j.state === 'err' && j.manual ? `<button class="ghost sm" data-job="${j.key}" data-a="manual">${esc(t('manual'))}</button>` : ''}${(j.state === 'err' || j.state === 'pausa') && j.podeContinuar && j.serverId ? `<button class="primary sm" data-job="${j.key}" data-a="continue">${esc(t('continueImport'))}</button>` : ''}${j.state === 'err' && (j.file || j.files) && !j.podeContinuar ? `<button class="ghost sm" data-job="${j.key}" data-a="retry">${esc(t('retry'))}</button>` : ''}${fim ? `<button class="ghost sm" data-job="${j.key}" data-a="dismiss">${esc(t(j.state === 'err' ? 'dismiss' : 'close'))}</button>` : ''}`;
      return `<li class="job ${j.state}" data-k="${j.key}">${icon}<div><b>${esc(t('transcribing', { f: j.name }))}</b><small aria-live="polite">${esc(j.msg || '')}</small>${bar}</div><div class="j-acts">${acts}</div>${j.aberto && evs.length ? passosHTML(evs, j.evAbertos || (j.evAbertos = new Set()), 'ev') : ''}</li>`;
    }).join('');
    for (const o of lista.querySelectorAll('.steps')) {
      const r = rolagem.get(o.closest('.job')?.dataset.k);
      o.scrollTop = !r || r.fim ? o.scrollHeight : r.top; // acompanha o fim enquanto lê, a não ser que a pessoa tenha subido
    }
  }
  // busca os eventos novos da leitura no servidor
  async function puxarEventos(job) {
    if (!job.serverId || !L.lib.importEvents) return;
    try {
      const r = await L.lib.importEvents(job.serverId, job.desde || 0);
      if (r.eventos.length) { (job.eventos ||= []).push(...r.eventos); job.desde = r.eventos.at(-1).id; }
    } catch (e) { /* tenta de novo na próxima volta */ }
  }
  // histórico das importações (o que aconteceu em cada uma), com as etapas sob demanda
  async function abrirHistorico() {
    let imps = [];
    try { imps = await L.lib.listImports(); } catch (e) { return toast(e.message); }
    const evs = new Map(), abertos = new Set(), mostrar = new Set();
    const m = modal(`<h2>${esc(t('importsTitle'))}</h2><div class="imp-h" id="imp-h"></div><div class="acts"><button class="primary" data-x="c">${esc(t('close'))}</button></div>`, { wide: true });
    const desenhar = () => {
      m.box.querySelector('#imp-h').innerHTML = imps.length ? imps.map(x => `<article><header><b title="${esc(x.arquivo)}">${esc(x.arquivo)}</b><span class="imp-st ${esc(x.status)}">${esc(t('st_' + x.status))}</span><small class="muted">${esc(new Date(x.criado_em).toLocaleString())}</small></header>
        <small>${esc(t('songsN', { n: x.musicas || 0 }))}${x.aviso ? ' · ' + esc(x.aviso) : ''}${x.erro ? ' · ' + esc(x.erro) : ''}</small>
        <div>${['erro', 'pausada'].includes(x.status) ? `<button class="primary sm" data-cont="${x.id}">${esc(t('continueImport'))}</button> ` : ''}<button class="ghost sm" data-imp="${x.id}" aria-expanded="${mostrar.has(x.id)}">${esc(mostrar.has(x.id) ? t('hideSteps') : t('steps', { n: evs.get(x.id)?.length ?? '…' }))}</button></div>
        ${mostrar.has(x.id) && evs.get(x.id) ? passosHTML(evs.get(x.id), abertos, 'hev') : ''}</article>`).join('') : `<p class="muted">${esc(t('importsNone'))}</p>`;
    };
    desenhar();
    m.box.addEventListener('click', async e => {
      if (e.target.closest('[data-x]')) return m.close();
      const c = e.target.closest('[data-cont]');
      if (c) {
        const id = +c.dataset.cont, x = imps.find(y => y.id === id);
        try {
          await L.lib.continueImport(id); m.close();
          const key = 'c' + id + Date.now().toString(36), job = { key, name: x?.arquivo || '', state: 'run', msg: t('queued', { n: 1 }), prog: null, serverId: id, desde: 0, eventos: [], aberto: true };
          L.jobs.set(key, job); renderJobs(); pollServer(job, Date.now());
        } catch (er) { toast(er.message); }
        return;
      }
      const b = e.target.closest('[data-imp]'), d = e.target.closest('[data-hev]');
      if (b) {
        const id = +b.dataset.imp;
        if (mostrar.has(id)) mostrar.delete(id); else { mostrar.add(id); if (!evs.has(id)) { try { evs.set(id, (await L.lib.importEvents(id, 0)).eventos); } catch (x) { evs.set(id, []); } } }
        desenhar(); m.box.querySelector(`[data-imp="${id}"]`)?.focus();
      }
      if (d) { const id = +d.dataset.hev; if (abertos.has(id)) abertos.delete(id); else abertos.add(id); desenhar(); m.box.querySelector(`[data-hev="${id}"]`)?.focus(); }
    });
  }
  function renderPlayerSong() {
    const s = L.songs.get(L.currentId);
    $('#pb-cover').innerHTML = coverSVG(s || { title: 'Tocata' });
    $('#ph-cover').innerHTML = coverSVG(s || { title: 'Tocata' });
    $('#pb-title').textContent = s ? s.title : t('noSong');
    $('#pb-sub').textContent = s ? [s.composer, s.origin].filter(Boolean).join(' · ') : '';
    $('#pb-practice').disabled = !s;
  }
  // atualização contínua do player e da onda da música atual
  let lastMode = null, lastFrac = -1;
  function tick(force) {
    const p = app.progress(), mode = app.mode();
    if (force || mode !== lastMode) {
      lastMode = mode;
      const playing = mode === 'listen' || mode === 'practice' || mode === 'review';
      $('#pb-play').innerHTML = playing ? ICON.pause.replace(/20/g, '24') : ICON.play.replace(/20/g, '24');
      $('#pb-play').setAttribute('aria-label', playing ? t('pause') : t('play'));
      const lbl = mode === 'practice' ? t('modePractice') : mode === 'review' ? t('modeReview') : '';
      $('#pb-mode').hidden = !lbl; $('#pb-mode').textContent = lbl;
      document.querySelectorAll('.trk').forEach(li => {
        const cur = li.dataset.id === L.currentId;
        li.setAttribute('aria-current', String(cur));
        li.classList.toggle('playing', cur && mode === 'listen');
        const s = L.songs.get(li.dataset.id), b = li.querySelector('.t-play');
        b.innerHTML = cur && mode === 'listen' ? ICON.pause : ICON.play;
        b.setAttribute('aria-label', t(cur && mode === 'listen' ? 'pauseX' : 'playX', { t: s?.title || '' }));
      });
    }
    if (!p) return;
    if (!L.seeking) {
      $('#pb-pos').value = Math.round(p.frac * 1000);
      $('#pb-cur').textContent = fmt(p.cur);
    }
    $('#pb-dur').textContent = fmt(p.total);
    $('#pb-pos').setAttribute('aria-valuetext', `${fmt(L.seeking ? p.total * $('#pb-pos').value / 1000 : p.cur)} / ${fmt(p.total)}`);
    if (force || Math.abs(p.frac - lastFrac) > 0.002) {
      lastFrac = p.frac;
      document.querySelectorAll('.trk .w1').forEach(w => { w.style.width = w.closest('.trk').dataset.id === L.currentId ? (p.frac * 100).toFixed(1) + '%' : '0'; });
    }
  }

  // ---------- tocar ----------
  async function loadSong(id) {
    const s = L.songs.get(id);
    if (!s) return false;
    if (L.currentId === id && app.hasScore()) return true;
    const text = await getText(id);
    const errs = app.loadSong(s, text);
    if (errs === false) return false;
    L.currentId = id;
    app.store.set('lastSong', id);
    renderPlayerSong(); tick(true);
    return true;
  }
  function setQueue(firstId, view = L.view) {
    let ids = viewSongs(view).map(s => s.id);
    if (!ids.includes(firstId)) ids = [firstId, ...ids];
    if (L.shuffle) { const rest = ids.filter(x => x !== firstId); for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; } ids = [firstId, ...rest]; }
    L.queue = ids; L.qi = ids.indexOf(firstId);
  }
  async function playSong(id, { from = 0, queue = true } = {}) {
    if (queue) setQueue(id);
    if (!await loadSong(id)) return;
    app.listen(from);
    tick(true);
  }
  async function togglePlaySong(id) {
    if (id === L.currentId && app.mode() === 'listen') { app.pause(); tick(true); return; }
    if (id === L.currentId && app.mode() === 'idle' && app.hasScore()) { if (!L.queue.includes(id)) setQueue(id); app.listen('resume'); tick(true); return; }
    playSong(id);
  }
  async function next(auto = false) {
    if (!L.currentId) return;
    if (!L.queue.length || L.queue[L.qi] !== L.currentId) setQueue(L.currentId);
    if (auto && L.repeat === 'one') return playSong(L.currentId, { queue: false });
    let i = L.qi + 1;
    if (i >= L.queue.length) { if (L.repeat === 'all' || !auto) i = 0; else { tick(true); return; } }
    L.qi = i;
    await playSong(L.queue[i], { queue: false });
  }
  async function prev() {
    const p = app.progress();
    if (p && p.cur > 3) { app.listen(0); return; }
    if (!L.currentId) return;
    if (!L.queue.length || L.queue[L.qi] !== L.currentId) setQueue(L.currentId);
    L.qi = (L.qi - 1 + L.queue.length) % L.queue.length;
    await playSong(L.queue[L.qi], { queue: false });
  }
  function togglePlayer() {
    const m = app.mode();
    if (m === 'listen') app.pause();
    else if (m === 'practice' || m === 'review') app.stop();
    else if (L.currentId) { if (!L.queue.length) setQueue(L.currentId); app.listen('resume'); }
    else { const f = viewSongs()[0]; if (f) playSong(f.id); }
    tick(true);
  }
  async function practiceSong(id) {
    if (!id || !await loadSong(id)) return;
    app.stop();
    app.go('praticar');
  }
  function playNextInQueue(id) {
    if (!L.currentId) return playSong(id);
    if (!L.queue.length) setQueue(L.currentId);
    L.queue = L.queue.filter(x => x !== id);
    L.qi = L.queue.indexOf(L.currentId);
    L.queue.splice(L.qi + 1, 0, id);
    toast(t('playNext') + ': ' + (L.songs.get(id)?.title || ''));
  }

  // ---------- importação: tudo que é anexado é transcrito e entra na lista ----------
  async function provider() {
    if (L.provider === undefined) L.provider = await detectOMR();
    return L.provider;
  }
  async function refreshProvider() {
    L.provider = undefined;
    const p = await provider();
    $('#omr-note').textContent = p ? (p.kind === 'server' ? t('aiServer') : t('aiArtifact')) : t('noAI');
  }
  // vários PDFs/fotos de uma vez: podem ser partes da mesma música (melodia, harmonia…) → um projeto só no servidor
  const ehOMR = f => /\.(pdf|png|jpe?g|webp)$/i.test(f.name) || f.type === 'application/pdf' || String(f.type).startsWith('image/');
  async function importFiles(files) {
    files = [...files];
    const omr = files.filter(ehOMR);
    if (omr.length >= 2 && L.lib.kind === 'server' && (await provider())?.kind === 'server') {
      const junto = await escolhaProjeto(omr);
      if (junto === null) return;
      if (junto) { importProject(omr); files = files.filter(f => !omr.includes(f)); }
    }
    for (const f of files) importFile(f);
  }
  function escolhaProjeto(files) {
    return new Promise(ok => {
      const m = modal(`<h2>${esc(t('sameSongQ', { n: files.length }))}</h2><p class="muted">${esc(t('sameSongHelp'))}</p><ul class="lista">${files.map(f => `<li>${esc(f.name)}</li>`).join('')}</ul>
        <div class="acts"><button class="ghost" data-x="c">${esc(t('cancel'))}</button><button class="ghost" data-x="0">${esc(t('sameSongNo'))}</button><button class="primary" data-x="1" autofocus>${esc(t('sameSongYes'))}</button></div>`);
      m.box.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) { m.close(); ok(b.dataset.x === 'c' ? null : b.dataset.x === '1'); } });
    });
  }
  async function importProject(files) {
    const key = 'p' + (++L.seq) + Date.now().toString(36);
    const job = { key, name: t('projectFiles', { n: files.length }), state: 'run', msg: t('queued', { n: 1 }), prog: null, files, projeto: true };
    L.jobs.set(key, job); renderJobs();
    const tok = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('');
    try {
      let primeiro = null;
      for (const [i, f] of files.entries()) { const r = await L.lib.startImport(f, { projeto: tok, total: files.length, ordem: i }, ({ enviado, total }) => { job.msg = t('uploading', { a: (enviado / 1048576).toFixed(1), b: (total / 1048576).toFixed(1) }) + ` (${i + 1}/${files.length})`; job.prog = enviado / total; renderJobs(); }); primeiro ??= r.id; }
      job.serverId = primeiro;
      return pollServer(job, Date.now());
    } catch (e) { job.state = 'err'; job.msg = t('importFailed', { e: e.message || String(e) }); renderJobs(); }
  }
  async function importFile(file) {
    const key = 'j' + (++L.seq) + Date.now().toString(36);
    const job = { key, name: file.name, state: 'run', msg: '', prog: null, file };
    L.jobs.set(key, job); renderJobs();
    const name = file.name.toLowerCase(), base = file.name.replace(/\.[^.]+$/, '') || 'Partitura';
    const set = (msg, prog) => { job.msg = msg; job.prog = prog; renderJobs(); };
    try {
      if (/\.mxl$/.test(name)) return done(job, [await addScore(await parseMXL(await file.arrayBuffer()), file.name, base)]);
      if (/\.(musicxml|xml)$/.test(name)) return done(job, [await addScore(parseMusicXML(await file.text()), file.name, base)]);
      if (/\.midi?$/.test(name)) return done(job, [await addScore(parseMIDI(await file.arrayBuffer()), file.name, base)]);
      if (/\.(txt|tocata)$/.test(name)) return done(job, await addPieces(splitPieces(await file.text(), { fallbackTitle: base }), file.name, key));
      const isPdf = name.endsWith('.pdf') || file.type === 'application/pdf';
      if (!isPdf && !/\.(png|jpe?g|webp)$/.test(name) && !file.type.startsWith('image/')) throw new Error(t('dropSub'));
      const prov = await provider();
      if (prov?.kind === 'server') {
        set(t('queued', { n: 1 }), null);
        const mb = x => (x / 1048576).toFixed(1).replace('.', ',');
        const r = await L.lib.startImport(file, null, ({ enviado, total }) => set(t('uploading', { a: mb(enviado), b: mb(total) }), enviado / total));
        job.serverId = r.id;
        return pollServer(job, Date.now());
      }
      set(t('rendering', { i: 0, n: '…' }), 0);
      const r = isPdf ? await pdfToImages(file, { onPage: (i, n) => set(t('rendering', { i, n }), 0.12 * i / n) }) : await imageFileToPage(file);
      L.pages.set(key, r.pages);
      if (!prov) { job.state = 'err'; job.manual = true; job.file = null; set(t('noAI'), null); return; }
      const pieces = await transcribePages(prov, r.pages, { fallbackTitle: base, onProgress: (f, i, n) => set(t('readingPage', { i, n }), 0.12 + 0.88 * f) });
      if (!pieces.length) throw new Error('nenhuma nota encontrada');
      done(job, await addPieces(pieces, file.name, key, { ia: true }));
    } catch (e) {
      job.state = 'err'; job.manual = L.pages.has(key); set(t('importFailed', { e: e.message || String(e) }), null);
    }
  }
  async function addScore(sc, origin, base) {
    return L.lib.add({ title: sc.title && sc.title !== 'Sem título' ? sc.title : base, composer: sc.composer || '', text: toTocata(sc), origin });
  }
  async function addPieces(pieces, origin, importKey, { ia = false } = {}) {
    const out = [];
    for (const pc of pieces) {
      try { out.push(await L.lib.add({ title: pc.title, text: pc.text, origin, pages: pc.pages, importId: importKey, ...(ia ? { verificada: false } : {}) })); } catch (e) { /* peça sem notas: ignora */ }
    }
    if (!out.length) throw new Error('nenhuma nota encontrada');
    return out;
  }
  async function pollServer(job, t0) {
    let falhas = 0;
    for (;;) {
      let st;
      try { st = await L.lib.importStatus(job.serverId); falhas = 0; await puxarEventos(job); } catch (e) {
        // servidor reiniciando (atualização) ou rede instável: a leitura continua no servidor; espera até ~5 min
        if (e.passageiro && ++falhas <= 60) { job.msg = t('serverRestarting'); job.prog = null; renderJobs(); await sleep(5000); continue; }
        job.state = 'err'; job.msg = t('importFailed', { e: e.message }); renderJobs(); return;
      }
      // pausada pelo limite de uso da IA: as músicas já lidas entram agora; o resto chega sozinho depois
      if (st.status === 'pausada') job.podeContinuar = true;
      if (st.status === 'concluida' || st.status === 'pausada') {
        await refresh();
        return done(job, st.partituras.map(p => L.songs.get(String(p.id))).filter(Boolean), st.aviso, st.status);
      }
      // músicas chegando aos poucos: a lista se atualiza enquanto o resto é lido
      if (st.status === 'lendo' && (st.musicas || 0) > (job.vistas || 0)) { job.vistas = st.musicas; await refresh(); }
      if (st.status === 'erro') {
        app.avisos?.(); job.state = 'err'; job.file = job.file || null; job.podeContinuar = true;
        if (st.musicas) await refresh();
        job.msg = t('importFailed', { e: st.erro || '?' }) + (st.musicas ? ' · ' + t('importKept', { n: st.musicas }) : '');
        job.aberto = true; renderJobs(); return;
      }
      const pg = /^(\d+)\/(\d+)$/.exec(st.progresso || '');
      if (st.projeto) { job.msg = t('projectWaiting', { a: pg?.[1] ?? 0, b: pg?.[2] ?? st.projeto.partes.length }) + ` · ${fmt((Date.now() - t0) / 1000)}`; job.prog = pg && +pg[2] ? Math.max(0.05, +pg[1] / +pg[2]) : null; renderJobs(); await sleep(2500); continue; }
      // a última etapa da leitura diz o que está sendo feito agora
      const ult = job.eventos?.at(-1)?.texto;
      job.msg = st.status === 'na_fila' && st.posicao_na_fila > 1 ? t('queued', { n: st.posicao_na_fila })
        : (ult ? ult + ' · ' : '') + (pg ? t('serverReadingPages', { a: pg[1], b: pg[2], s: fmt((Date.now() - t0) / 1000) }) : t('serverReading', { s: fmt((Date.now() - t0) / 1000) }));
      job.prog = pg && +pg[2] ? +pg[1] / +pg[2] : null; renderJobs();
      await sleep(2500);
    }
  }
  async function done(job, added, aviso, status) {
    // leitura no servidor: o item fica na lista com o resumo e as etapas, até a pessoa fechar
    if (job.serverId) {
      job.state = status === 'pausada' ? 'pausa' : added.length ? 'ok' : 'err';
      job.msg = status === 'pausada' ? t('importPaused', { f: job.name, a: aviso || '' }) : t('importDone', { f: job.name, n: added.length }) + (aviso ? ' ' + aviso : '');
      if (!added.length || aviso || status === 'pausada') job.aberto = true;
    } else L.jobs.delete(job.key);
    app.avisos?.();
    if (L.lib.kind === 'local' || !job.serverId) await refresh(); else renderAll();
    if (L.view !== 'all') { L.view = 'all'; L.q = ''; $('#q').value = ''; }
    renderSide(); renderHead(); renderTracks(added.map(s => s.id)); renderJobs();
    const msg = t('added', { n: added.length, f: job.name }) + (aviso ? ' ' + aviso : '');
    announce(msg + ': ' + added.map(s => s.title).join(', '));
    toast(msg, added.length ? { label: t('play'), fn: () => playSong(added[0].id) } : null);
    if (added.length && app.mode() === 'idle' && (!L.currentId || L.currentId.startsWith(DEMO))) await loadSong(added[0].id);
  }
  async function resumeServerJobs() {
    if (L.lib.kind !== 'server') return;
    try {
      for (const imp of await L.lib.pendingImports()) {
        const key = 's' + imp.id;
        if (L.jobs.has(key)) continue;
        const job = { key, name: imp.arquivo, state: 'run', msg: '', prog: null, serverId: imp.id };
        L.jobs.set(key, job); renderJobs();
        pollServer(job, Date.parse(imp.criado_em) || Date.now());
      }
    } catch (e) { /* sem importações */ }
  }

  // ---------- revisão da transcrição (páginas do original ao lado do texto) ----------
  function rangeOf(pages) {
    const nums = String(pages || '').match(/\d+/g)?.map(Number) || [];
    return nums.length ? [Math.min(...nums), Math.max(...nums)] : [1, Infinity];
  }
  async function pagesFor(s) {
    const [a, b] = rangeOf(s.pages);
    const cached = s.importId && L.pages.get(String(s.importId));
    if (cached) { const f = cached.filter(p => p.page >= a && p.page <= b); return f.length ? f : cached; }
    if (L.lib.kind === 'server' && s.importId) {
      const r = await fetch(L.lib.originalUrl(s.importId), { credentials: 'same-origin' });
      if (!r.ok) return [];
      const blob = await r.blob();
      if (blob.type === 'application/pdf') return (await pdfToImages(await blob.arrayBuffer(), { first: a, last: b, maxPages: 12 })).pages;
      return [{ url: URL.createObjectURL(blob), page: 1 }];
    }
    return [];
  }
  function editorErrors(text) {
    const ps = splitPieces(text);
    if (ps.length <= 1) return parseTocata(text).errors;
    return ps.flatMap(p => parseTocata(p.text).errors.map(e => `${p.title}: ${e}`));
  }
  function openEditor({ heading, text, pages, saveLabel, onSave }) {
    const m = modal(`<h2>${esc(heading)}</h2>
      <div class="rv"><div class="rv-pages" aria-label="${esc(t('origPages'))}" tabindex="0"><p>${esc(t('loadingPages'))}</p></div>
      <div><p class="muted">${esc(t('editorHelp'))}</p><textarea id="editor" spellcheck="false" aria-label="${esc(heading)}" aria-describedby="editor-errors"></textarea><ul id="editor-errors" aria-live="polite"></ul></div></div>
      <div class="acts"><button class="ghost" data-x="cancel">${esc(t('cancel'))}</button><button class="ghost" data-x="save">${esc(saveLabel)}</button><button class="primary" data-x="savep">${esc(t('savePractice'))}</button></div>`, { wide: true });
    const ed = m.box.querySelector('#editor'), errEl = m.box.querySelector('#editor-errors');
    ed.value = text;
    const showErrs = () => {
      const errs = editorErrors(ed.value);
      errEl.innerHTML = errs.length ? errs.slice(0, 8).map(e => `<li>${esc(e)}</li>`).join('') + (errs.length > 8 ? `<li>… +${errs.length - 8}</li>` : '') : `<li class="ok">${esc(t('noProblems'))}</li>`;
    };
    showErrs();
    let deb; ed.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(showErrs, 300); });
    Promise.resolve(pages).then(ps => {
      const box = m.box.querySelector('.rv-pages');
      box.innerHTML = ps && ps.length ? ps.map(p => `<figure><img src="${p.url}" alt="${esc(t('pageShort', { p: p.page }))}"><figcaption>${esc(t('pageShort', { p: p.page }))}</figcaption></figure>`).join('') : `<p>${esc(t('noPages'))}</p>`;
    }).catch(() => { m.box.querySelector('.rv-pages').innerHTML = `<p>${esc(t('noPages'))}</p>`; });
    m.box.addEventListener('click', async e => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'cancel') return m.close();
      b.disabled = true;
      try { await onSave(ed.value, b.dataset.x === 'savep'); m.close(); } catch (ex) { errEl.innerHTML = `<li>${esc(ex.message)}</li>`; b.disabled = false; }
    });
  }
  // ---------- verificação da transcrição: pontos suspeitos ao lado do original ----------
  const LETRAS = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const ORDEM_S = [3, 0, 4, 1, 5, 2, 6], ORDEM_B = [6, 2, 5, 1, 4, 0, 3];
  // pauta curta em SVG de um compasso (grafia do texto), com tokens destacados
  function miniPauta(tokens, { clef = 'G', kf = 0, marcar = new Set(), cor = '#d92d3e' } = {}) {
    const g = 7, mid = 34, x0 = 30 + Math.abs(kf) * 7, w = x0 + 12 + tokens.length * 30;
    const ref = clef === 'G' ? 4 * 7 + 6 : clef === 'F' ? 3 * 7 + 1 : 4 * 7;
    const y = idx => mid - (idx - ref) * g / 2;
    const armAcc = l => kf > 0 && ORDEM_S.slice(0, kf).includes(l) ? 1 : kf < 0 && ORDEM_B.slice(0, -kf).includes(l) ? -1 : 0;
    let s = `<svg viewBox="0 0 ${w} 70" width="${w}" height="70" role="img" aria-hidden="true" class="mini-pauta">`;
    for (let i = -2; i <= 2; i++) s += `<line x1="0" x2="${w}" y1="${mid + i * g}" y2="${mid + i * g}" stroke="#3a3550" stroke-width="1"/>`;
    s += `<text x="1" y="${mid + (clef === 'G' ? g * 1.45 : g * 0.9)}" font-size="${g * 4.2}" font-family="serif">${clef === 'G' ? '𝄞' : clef === 'F' ? '𝄢' : '𝄡'}</text>`;
    const desloc = clef === 'F' ? -14 : clef === 'C' ? -7 : 0;
    const S = [38, 35, 39, 36, 33, 37, 34], B = [34, 37, 33, 36, 32, 35, 31];
    (kf > 0 ? S : B).slice(0, Math.abs(kf)).forEach((d, k) => { s += `<text x="${24 + k * 7}" y="${y(d + desloc) + g * 0.5}" font-size="${g * 1.5}" font-family="serif">${kf > 0 ? '♯' : '♭'}</text>`; });
    tokens.forEach((tk, i) => {
      const x = x0 + 14 + i * 30, c = marcar.has(i) ? cor : '#17122b';
      if (tk.rest || !tk.ok) { s += `<text x="${x - 4}" y="${mid + 5}" font-size="16" font-family="serif" fill="${c}">${tk.rest ? '𝄽' : '?'}</text>`; return; }
      const cab = tk.pp.split('+').map(p => /^([A-Ga-g])(##|bb|#|b|n|♯|♭)?(-?\d)$/.exec(p)).filter(Boolean).map(m => {
        const l = LETRAS[m[1].toUpperCase()], acc = { '#': 1, '♯': 1, '##': 2, b: -1, '♭': -1, bb: -2, n: 0 }[m[2] || ''] ?? 0;
        return { l, idx: (+m[3]) * 7 + l, acc, mostra: acc !== armAcc(l) }; // altura absoluta: B4 em Fá maior é Si bequadro
      });
      const ys = cab.map(q => y(q.idx));
      for (const q of cab) {
        const yy = y(q.idx);
        for (let ly = mid + g * 3; ly <= yy + 1; ly += g) s += `<line x1="${x - 8}" x2="${x + 8}" y1="${ly}" y2="${ly}" stroke="#3a3550"/>`;
        for (let ly = mid - g * 3; ly >= yy - 1; ly -= g) s += `<line x1="${x - 8}" x2="${x + 8}" y1="${ly}" y2="${ly}" stroke="#3a3550"/>`;
        s += `<ellipse cx="${x}" cy="${yy}" rx="${g * 0.62}" ry="${g * 0.44}" transform="rotate(-20 ${x} ${yy})" fill="${tk.dur >= 2 ? 'none' : c}" stroke="${c}" stroke-width="1.5"/>`;
        if (q.mostra) s += `<text x="${x - 14}" y="${yy + 4}" font-size="${g * 1.5}" font-family="serif" fill="${c}">${q.acc > 0 ? '♯' : q.acc < 0 ? '♭' : '♮'}</text>`;
        if ([1.5, 3, 0.75].some(d => Math.abs(tk.dur - d) < 1e-3)) s += `<circle cx="${x + 8}" cy="${yy - 2}" r="1.6" fill="${c}"/>`;
      }
      if (tk.dur < 4 && ys.length) {
        const sobe = (Math.min(...ys) + Math.max(...ys)) / 2 > mid, sx = x + (sobe ? g * 0.58 : -g * 0.58);
        const y1 = sobe ? Math.max(...ys) : Math.min(...ys), y2 = sobe ? Math.min(...ys) - g * 3.2 : Math.max(...ys) + g * 3.2;
        s += `<line x1="${sx}" x2="${sx}" y1="${y1}" y2="${y2}" stroke="${c}" stroke-width="1.3"/>`;
        const fl = tk.dur <= 0.25 + 1e-3 ? 2 : tk.dur <= 0.5 + 1e-3 ? 1 : 0;
        for (let f = 0; f < fl; f++) { const fy = y2 + (sobe ? f * 6 : -f * 6); s += `<path d="M${sx} ${fy} q ${g} ${sobe ? g : -g} ${g * 0.6} ${sobe ? g * 2 : -g * 2}" fill="none" stroke="${c}" stroke-width="1.3"/>`; }
      }
    });
    return s + `<line x1="${w - 1}" x2="${w - 1}" y1="${mid - 2 * g}" y2="${mid + 2 * g}" stroke="#3a3550"/></svg>`;
  }
  const TIPO_ROT = { ritmo: 'ptRhythm', dissonancia: 'ptDissonance', harmonia: 'ptHarmony', fora_do_tom: 'ptOutOfKey', oitava: 'ptOctave' };
  async function openVerify(id) {
    const s = L.songs.get(id); if (!s || s.kind !== 'mine') return;
    const original = await getText(id);
    let texto = original, ignorados = new Set(), aplicadas = 0, pontos = [];
    const status = () => s.verificada === 1 ? t('verifiedOn', { d: s.verificadaEm ? new Date(s.verificadaEm).toLocaleString() : '' }) : s.verificada === 0 ? t('unverifiedHint') : t('verifyOptional');
    const m = modal(`<h2>${esc(t('verifyTitle'))} · ${esc(s.title)}</h2>
      <p class="muted vf-status">${esc(status())}</p>
      <div class="rv vf"><div class="rv-pages" aria-label="${esc(t('origPages'))}" tabindex="0"><p>${esc(t('loadingPages'))}</p></div>
      <div class="vf-dir"><p class="muted">${esc(t('verifyHelp'))}</p><p class="vf-conta" role="status" aria-live="polite"></p><div class="vf-lista"></div>
      <details class="vf-ed"><summary>${esc(t('verifyEditText'))}</summary><textarea id="vf-text" spellcheck="false" aria-label="${esc(t('verifyEditText'))}" aria-describedby="vf-errs"></textarea><ul id="vf-errs" aria-live="polite"></ul></details></div></div>
      <div class="acts">${s.verificada === 1 ? `<button class="ghost" data-x="desverificar">${esc(t('unverifyBtn'))}</button>` : ''}<button class="ghost" data-x="cancel">${esc(t('cancel'))}</button><button class="ghost" data-x="save">${esc(t('saveChanges'))}</button><button class="primary" data-x="aprovar">${esc(t('approveBtn'))}</button></div>`, { wide: true });
    const ta = m.box.querySelector('#vf-text'), lista = m.box.querySelector('.vf-lista');
    ta.value = texto;
    const chave = p => `${p.tipo}|${p.parteIdx}|${p.compasso}|${p.tokenIdx}|${p.msg}`;
    // página do original onde o compasso deve estar (proporcional, pelas páginas da música)
    let figs = [];
    const verOriginal = compasso => {
      if (!figs.length) return;
      const total = Math.max(1, ...tokensDoTexto(texto).parts.map(p => p.measures.length));
      const n = figs.length, k = Math.min(n - 1, Math.floor((compasso - 1) * n / total));
      figs.forEach((f, i) => f.classList.toggle('alvo', i === k));
      figs[k].scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    const desenhar = () => {
      pontos = diagnosticar(texto);
      const abertos = pontos.filter(p => !ignorados.has(chave(p)));
      const tx = tokensDoTexto(texto);
      m.box.querySelector('.vf-conta').textContent = abertos.length ? t('pointsOpen', { n: abertos.length, a: aplicadas }) : t('pointsNone', { a: aplicadas });
      lista.innerHTML = abertos.map((p, i) => {
        const parte = tx.parts[p.parteIdx], med = parte?.measures[p.compasso - 1];
        const antes = med ? miniPauta(med.tokens, { clef: parte.clef || 'G', kf: tx.keyFifths, marcar: new Set(p.tokenIdx >= 0 ? [p.tokenIdx] : [med.tokens.length - 1]) }) : '';
        let depois = '';
        if (p.opcoes[0] && med) {
          const tx2 = tokensDoTexto(aplicarEdicoes(texto, p.opcoes[0].edicoes)), m2 = tx2.parts[p.parteIdx]?.measures[p.compasso - 1];
          if (m2) depois = miniPauta(m2.tokens, { clef: parte.clef || 'G', kf: tx.keyFifths, cor: '#169b62', marcar: new Set(m2.tokens.map((tk, j) => j).filter(j => !med.tokens[j] || med.tokens[j].raw !== m2.tokens[j].raw)) });
        }
        return `<article class="vf-p" data-i="${i}" aria-label="${esc(t('measure'))} ${p.compasso}">
          <header><b>${esc(t('measure'))} ${p.compasso}</b> · ${esc(p.parte)} <span class="chip warn">${esc(t(TIPO_ROT[p.tipo]))}</span></header>
          <p>${esc(p.msg)}</p>
          <div class="vf-pautas"><figure><figcaption>${esc(t('asTranscribed'))}</figcaption>${antes}</figure>${depois ? `<figure><figcaption>${esc(t('withFix'))}</figcaption>${depois}</figure>` : ''}</div>
          <div class="row">${p.opcoes.map((o, j) => `<button class="${j ? 'ghost' : 'primary'} sm" data-ap="${i}:${j}">${esc(o.rotulo)}</button>`).join('')}
            <button class="ghost sm" data-ig="${i}">${esc(t('keepAsIs'))}</button>${figs.length ? `<button class="ghost sm" data-ver="${p.compasso}">${esc(t('seeOriginal'))}</button>` : ''}</div>
        </article>`;
      }).join('');
      const errs = parseTocata(texto).errors;
      m.box.querySelector('#vf-errs').innerHTML = errs.slice(0, 6).map(e => `<li>${esc(e)}</li>`).join('');
    };
    desenhar();
    Promise.resolve(pagesFor(s)).then(ps => {
      const box = m.box.querySelector('.rv-pages');
      box.innerHTML = ps && ps.length ? ps.map(p => `<figure><img src="${p.url}" alt="${esc(t('pageShort', { p: p.page }))}"><figcaption>${esc(t('pageShort', { p: p.page }))}</figcaption></figure>`).join('') : `<p>${esc(t('noPages'))}</p>`;
      figs = [...box.querySelectorAll('figure')];
      if (figs.length) desenhar();
    }).catch(() => { m.box.querySelector('.rv-pages').innerHTML = `<p>${esc(t('noPages'))}</p>`; });
    let deb; ta.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { texto = ta.value; desenhar(); }, 350); });
    const salvar = async verificada => {
      const mudou = texto !== original;
      const r = await L.lib.update(id, { ...(mudou ? { text: texto } : {}), ...(verificada != null ? { verificada } : {}) });
      if (verificada != null) { s.verificada = verificada ? 1 : 0; s.verificadaEm = verificada ? new Date().toISOString() : null; }
      if (mudou) L.texts.delete(id);
      await refresh();
      if (mudou && id === L.currentId) { L.currentId = null; await loadSong(id); }
      return r;
    };
    m.box.addEventListener('click', async e => {
      const b = e.target.closest('[data-ap],[data-ig],[data-ver],[data-x]'); if (!b) return;
      const abertos = pontos.filter(p => !ignorados.has(chave(p)));
      if (b.dataset.ap) {
        const [i, j] = b.dataset.ap.split(':').map(Number), p = abertos[i];
        texto = aplicarEdicoes(texto, p.opcoes[j].edicoes); ta.value = texto; aplicadas++; desenhar();
        (lista.querySelector('[data-ap]') || m.box.querySelector('[data-x=aprovar]')).focus();
        return;
      }
      if (b.dataset.ig) { ignorados.add(chave(abertos[+b.dataset.ig])); desenhar(); (lista.querySelector('[data-ap]') || m.box.querySelector('[data-x=aprovar]')).focus(); return; }
      if (b.dataset.ver) return verOriginal(+b.dataset.ver);
      const x = b.dataset.x;
      if (x === 'cancel') return m.close();
      try {
        b.disabled = true;
        if (x === 'save') { await salvar(null); m.close(); toast(t('saved')); }
        if (x === 'desverificar') { await salvar(false); m.close(); toast(t('markedUnverified')); }
        if (x === 'aprovar') {
          const n = pontos.filter(p => !ignorados.has(chave(p))).length;
          if (n && !await confirmBox(t('approveWithOpen', { n }), t('approveBtn'))) { b.disabled = false; return; }
          await salvar(true); m.close(); toast(t('approvedToast', { t: s.title }));
        }
      } catch (ex) { b.disabled = false; toast(ex.message); }
    });
  }
  async function openReview(id) {
    const s = L.songs.get(id); if (!s) return;
    const text = await getText(id);
    openEditor({
      heading: `${t('reviewNotes')} · ${s.title}`, text, pages: pagesFor(s), saveLabel: s.kind === 'mine' ? t('save') : t('saveCopy'),
      onSave: async (tx, practice) => {
        let target = id;
        if (s.kind === 'mine') { await L.lib.update(id, { text: tx }); L.texts.delete(id); }
        else target = (await L.lib.add({ text: tx, origin: s.origin || s.title, pages: s.pages })).id;
        await refresh();
        if (target === L.currentId || practice) { L.currentId = null; await loadSong(target); }
        toast(t('saved'));
        if (practice) practiceSong(target);
      }
    });
  }
  function openManual(job) {
    const base = job.name.replace(/\.[^.]+$/, '');
    openEditor({
      heading: `${t('manual')} · ${job.name}`, text: `@title ${base}\n@tempo 96\n@time 4/4\n@key 0\n@part Melodia\n`, pages: L.pages.get(job.key) || [], saveLabel: t('save'),
      onSave: async (tx, practice) => {
        const pieces = splitPieces(tx, { fallbackTitle: base });
        const added = await addPieces(pieces, job.name, job.key);
        await done(job, added);
        if (practice) practiceSong(added[0].id);
      }
    });
  }

  // ---------- ações de música e playlist ----------
  async function deleteSong(id) {
    const s = L.songs.get(id);
    if (!await confirmBox(t('confirmDelete', { t: s.title }), t('del'))) return;
    await L.lib.remove(id);
    L.queue = L.queue.filter(x => x !== id);
    if (id === L.currentId) { app.stop(); L.currentId = null; }
    await refresh();
  }
  // nova música a partir desta, transcrita para o instrumento escolhido (melodia, baixo, uma pauta ou todas)
  async function adaptSong(id) {
    const s = L.songs.get(id);
    const sc = parseTocata(await getText(id)).score;
    if (s.title) sc.title = s.title;
    const f = detectarFormacao(sc), lang = getLang();
    const nomeInst = k => INSTRUMENTS[k].name[lang] || INSTRUMENTS[k].name.pt;
    const ps = sc.parts.map((p, i) => ({ p, i })).filter(x => x.p.notes.length);
    const mel = parteDaMelodia(sc);
    const inicial = app.instrument?.() || INSTRUMENT_ORDER[0];
    const pautas = f.pautas.map(x => `${CLEF_SYMBOL[x.clave]} ${x.nome}`).join(' · ');
    const m = modal(`<h2>${esc(t('adaptTitle', { t: sc.title }))}</h2>
      <p class="muted">${esc(t('writtenFor', { f: f.texto }))}${pautas ? ' — ' + esc(pautas) : ''}</p>
      <form class="adapt">
        <label>${esc(t('adaptInst'))}<select name="inst" class="inp">${INSTRUMENT_ORDER.map(k => `<option value="${k}"${k === inicial ? ' selected' : ''}>${esc(nomeInst(k))}</option>`).join('')}</select></label>
        <label>${esc(t('adaptSource'))}<select name="fonte" class="inp"></select></label>
        <label>${esc(t('adaptKey'))}<select name="transp" class="inp"><option value="auto">${esc(t('keyAuto'))}</option><option value="oitava">${esc(t('keyKeep'))}</option>${[-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].map(n => `<option value="${n}">${esc(t('keyShift', { n: n > 0 ? '+' + n : n }))}</option>`).join('')}</select></label>
        <p class="muted" role="status" data-prev></p>
        <div class="acts"><button type="button" class="ghost" data-x="0">${esc(t('cancel'))}</button><button class="primary">${esc(t('adaptCreate'))}</button></div>
      </form>`);
    const fm = m.box.querySelector('form');
    let atual = null;
    const fontes = () => {
      const inst = INSTRUMENTS[fm.inst.value], prev = fm.fonte.value;
      const ops = [...(inst.poly && ps.length > 1 ? [['todas', t('srcAll')]] : []), ['melodia', t('srcMelody', { p: ps.length > 1 ? ': ' + mel.name : '' })], ...(ps.length > 1 ? [['baixo', t('srcBass')]] : []), ...(ps.length > 1 ? ps.map(x => [String(x.i), t('srcPart', { p: x.p.name })]) : [])];
      fm.fonte.innerHTML = ops.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
      if (ops.some(o => o[0] === prev)) fm.fonte.value = prev;
    };
    const calc = () => {
      const k = fm.inst.value, inst = { ...INSTRUMENTS[k], nome: nomeInst(k) };
      const fonte = /^\d+$/.test(fm.fonte.value) ? +fm.fonte.value : fm.fonte.value;
      const tr = /^-?\d+$/.test(fm.transp.value) ? +fm.transp.value : fm.transp.value;
      atual = adaptar(sc, inst, { fonte, transpor: tr });
      const sm = ((atual.semitons % 12) + 12) % 12, st = sm > 6 ? sm - 12 : sm;
      m.box.querySelector('[data-prev]').textContent = atual.extensao ? t('adaptPreview', {
        a: midiName(atual.extensao[0]), b: midiName(atual.extensao[1]),
        k: st ? t('shifted', { n: st > 0 ? '+' + st : st }) : t('sameKey'), o: atual.fora ? t('someOut', { n: atual.fora }) : t('allFit')
      }) : '';
    };
    fontes(); calc();
    fm.addEventListener('change', e => { if (e.target.name === 'inst') fontes(); calc(); });
    m.box.querySelector('[data-x="0"]').addEventListener('click', () => m.close());
    fm.addEventListener('submit', async e => {
      e.preventDefault();
      const novo = await L.lib.add({ title: atual.score.title, composer: sc.composer || '', text: toTocata(atual.score), origin: s.origin || '', pages: s.pages || '', ...(s.verificada === 0 ? { verificada: false } : {}) });
      m.close(); await refresh();
      toast(t('adaptCreated', { t: novo.title }), { label: t('practiceThis'), fn: () => practiceSong(novo.id) });
    });
  }
  async function exportSong(id) { if (await loadSong(id)) app.exportWav(); }
  async function addToPl(pl, id) {
    if (pl.items.includes(id)) return;
    await L.lib.savePlaylist(pl.id, { items: [...pl.items, id] });
    await refresh(); toast(t('addedTo', { t: pl.name }));
  }
  async function newPlaylist(items = []) {
    const name = await promptBox(t('newPlaylist'), t('plName'), '', t('create'));
    if (!name) return;
    const p = await L.lib.createPlaylist(name, items);
    L.view = p.id; await refresh(); toast(t('plCreated', { t: p.name }));
  }
  async function moveInPl(pl, id, d) {
    const it = pl.items.slice(), i = it.indexOf(id), j = i + d;
    if (i < 0 || j < 0 || j >= it.length) return;
    [it[i], it[j]] = [it[j], it[i]];
    await L.lib.savePlaylist(pl.id, { items: it }); await refresh();
    document.querySelector(`.trk[data-id="${CSS.escape(id)}"] .t-more`)?.focus();
  }
  function songMenu(btn, id) {
    const s = L.songs.get(id), pl = userPl(L.view);
    const items = [
      { label: t('playNext'), action: () => playNextInQueue(id) },
      { label: t('addToPl') + '…', action: () => openMenu(btn, [{ head: t('addToPl') }, ...L.playlists.map(p => ({ label: p.name, disabled: p.items.includes(id), action: () => addToPl(p, id) })), ...(L.playlists.length ? ['-'] : []), { label: t('newPlaylist') + '…', action: () => newPlaylist([id]) }]) }
    ];
    if (pl) {
      const i = pl.items.indexOf(id);
      items.push({ label: t('moveUp'), disabled: i <= 0, action: () => moveInPl(pl, id, -1) }, { label: t('moveDown'), disabled: i >= pl.items.length - 1, action: () => moveInPl(pl, id, 1) },
        { label: t('removeFromPl'), action: async () => { await L.lib.savePlaylist(pl.id, { items: pl.items.filter(x => x !== id) }); await refresh(); } });
    }
    if (s.kind === 'mine') items.push('-', { label: s.verificada === 0 ? t('verifyNow') : t('verifyTitle'), action: () => openVerify(id) });
    items.push(s.kind === 'mine' ? '-' : '-', { label: t('reviewNotes'), action: () => openReview(id) }, { label: t('practiceThis'), action: () => practiceSong(id) }, { label: t('adaptTo'), action: () => adaptSong(id) }, { label: t('exportWav'), action: () => exportSong(id) });
    if (s.kind === 'mine' && L.lib.bulk) items.push({ label: t('selTag'), action: () => tagDialog([id]) });
    if (s.kind === 'mine') items.push('-', { label: t('deleteSong'), danger: true, action: () => deleteSong(id) });
    // músicas vindas de um PDF lido no servidor: reler o arquivo inteiro ou apagar todas de uma vez
    if (s.kind === 'mine' && /^\d+$/.test(String(s.importId || '')) && L.lib.rereadImport) {
      const doArq = [...L.songs.values()].filter(x => String(x.importId) === String(s.importId)).map(x => x.id);
      const f = s.origin || 'PDF', n = doArq.length;
      items.push({ label: t('rereadFile', { n }), action: async () => {
        if (!await confirmBox(t('confirmReread', { f, n }), t('reread'))) return;
        try {
          await L.lib.rereadImport(s.importId);
          const key = 's' + s.importId;
          const job = { key, name: f, state: 'run', msg: t('queued', { n: 1 }), prog: null, serverId: +s.importId };
          L.jobs.set(key, job); renderJobs(); pollServer(job, Date.now());
        } catch (e) { toast(e.message); }
      } });
      items.push({ label: t('deleteImportSongs', { n }), danger: true, action: async () => {
        if (!await confirmBox(t('confirmDeleteImport', { f, n }), t('del'))) return;
        await L.lib.deleteImportSongs(s.importId);
        L.queue = L.queue.filter(x => !doArq.includes(x));
        if (doArq.includes(L.currentId)) { app.stop(); L.currentId = null; }
        await refresh();
      } });
    }
    openMenu(btn, items);
  }
  function plMenu(btn) {
    const pl = userPl(L.view); if (!pl) return;
    openMenu(btn, [
      { label: t('rename') + '…', action: async () => { const n = await promptBox(t('rename'), t('plName'), pl.name, t('save')); if (n) { await L.lib.savePlaylist(pl.id, { name: n }); await refresh(); } } },
      { label: t('deletePl'), danger: true, action: async () => { if (await confirmBox(t('confirmDelete', { t: pl.name }), t('del'))) { await L.lib.deletePlaylist(pl.id); L.view = 'all'; await refresh(); } } }
    ]);
  }

  // ---------- menus, janelas e avisos acessíveis ----------
  let menuState = null;
  function closeMenu(refocus) {
    if (!menuState) return;
    const { m, anchor, outside } = menuState;
    menuState = null; m.remove(); document.removeEventListener('mousedown', outside, true);
    anchor.setAttribute('aria-expanded', 'false');
    if (refocus) anchor.focus();
  }
  function openMenu(anchor, items) {
    closeMenu(false);
    const m = document.createElement('div');
    m.className = 'menu'; m.setAttribute('role', 'menu');
    m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : it.head ? `<div class="mh" role="presentation">${esc(it.head)}</div>` : `<button role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}"${it.disabled ? ' aria-disabled="true"' : ''}>${esc(it.label)}</button>`).join('');
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    let top = r.bottom + 4, left = Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8);
    if (left < 8) left = 8;
    if (top + m.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - m.offsetHeight - 4);
    m.style.top = top + 'px'; m.style.left = left + 'px';
    anchor.setAttribute('aria-expanded', 'true');
    const btns = [...m.querySelectorAll('button')];
    (btns.find(b => b.getAttribute('aria-disabled') !== 'true') || btns[0])?.focus();
    m.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || b.getAttribute('aria-disabled') === 'true') return;
      const it = items[+b.dataset.i]; closeMenu(false); Promise.resolve(it.action()).catch(ex => toast(ex.message));
    });
    m.addEventListener('keydown', e => {
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); btns.at(-1).focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
      else if (e.key === 'Tab') closeMenu(false);
    });
    const outside = e => { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeMenu(false); };
    setTimeout(() => document.addEventListener('mousedown', outside, true));
    menuState = { m, anchor, outside };
  }
  function modal(html, { wide = false } = {}) {
    const prev = document.activeElement;
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
    document.body.appendChild(bg);
    const box = bg.firstElementChild, h = box.querySelector('h2');
    if (h) { h.id = 'mh' + (++L.seq); box.setAttribute('aria-labelledby', h.id); }
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    };
    function close() { bg.remove(); document.removeEventListener('keydown', onKey, true); prev?.focus?.(); }
    document.addEventListener('keydown', onKey, true);
    bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
    setTimeout(() => (box.querySelector('[autofocus]') || box.querySelector('textarea, input') || box.querySelector('.primary') || box).focus());
    return { box, close };
  }
  function confirmBox(text, okLabel) {
    return new Promise(ok => {
      const m = modal(`<h2>${esc(okLabel)}</h2><p>${esc(text)}</p><div class="acts"><button class="ghost" data-x="0">${esc(t('cancel'))}</button><button class="primary" data-x="1" autofocus>${esc(okLabel)}</button></div>`);
      m.box.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) { m.close(); ok(b.dataset.x === '1'); } });
    });
  }
  function promptBox(title, label, value, okLabel) {
    return new Promise(ok => {
      const m = modal(`<h2>${esc(title)}</h2><form><label>${esc(label)}<input class="inp" maxlength="80" required value="${esc(value)}"></label><div class="acts" style="margin-top:14px"><button type="button" class="ghost" data-x="0">${esc(t('cancel'))}</button><button class="primary">${esc(okLabel)}</button></div></form>`);
      const inp = m.box.querySelector('input');
      m.box.querySelector('form').addEventListener('submit', e => { e.preventDefault(); const v = inp.value.trim(); if (!v) return; m.close(); ok(v); });
      m.box.querySelector('[data-x="0"]').addEventListener('click', () => { m.close(); ok(null); });
    });
  }
  let toastTimer = null;
  function toast(msg, action) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action.label)}</button>` : '');
    el.hidden = false;
    if (action) el.querySelector('button').onclick = () => { el.hidden = true; action.fn(); };
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, action ? 9000 : 4500);
  }
  function announce(msg) { const a = $('#announcer'); a.textContent = ''; setTimeout(() => { a.textContent = msg; }, 50); }

  // ---------- eventos ----------
  function bind() {
    $('#pl-list').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (!b) return; L.view = b.dataset.view; L.q = ''; $('#q').value = ''; L.sel.clear(); L.lastSel = null; renderSide(); renderHead(); renderTracks(); $('#pl-name').focus?.(); });
    $('#btn-newpl').addEventListener('click', () => newPlaylist());
    $('#pl-more').addEventListener('click', e => plMenu(e.currentTarget));
    $('#pl-play').addEventListener('click', () => { const f = viewSongs()[0]; if (f) { L.shuffle = false; syncShuffle(); playSong(f.id); } });
    $('#pl-shuffle').addEventListener('click', () => { const l = viewSongs(); if (!l.length) return; L.shuffle = true; syncShuffle(); playSong(l[Math.floor(Math.random() * l.length)].id); });
    let deb; $('#q').addEventListener('input', e => { clearTimeout(deb); deb = setTimeout(() => { L.q = e.target.value; renderTracks(); }, 150); });
    $('#pl-select').addEventListener('click', () => setSelecting(!L.selecting));
    $('#pl-imports').addEventListener('click', abrirHistorico);
    $('#selbar').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b && !b.disabled) selAction(b.dataset.s, b).catch(ex => toast(ex.message)); });
    $('#tracks').addEventListener('click', e => {
      const li = e.target.closest('.trk'); if (!li) return;
      const id = li.dataset.id;
      // no modo de seleção, clicar na linha (fora dos botões) marca; Shift marca o intervalo
      if (L.selecting && !e.target.closest('.t-more, .t-prac')) { if (e.target.closest('.t-chk')) e.preventDefault(); return toggleSel(id, e.shiftKey); }
      if (e.target.closest('.t-play, .t-title')) return togglePlaySong(id);
      if (e.target.closest('.t-prac')) return practiceSong(id);
      const more = e.target.closest('.t-more'); if (more) return songMenu(more, id);
      const w = e.target.closest('.wave');
      if (w) { const r = w.getBoundingClientRect(), f = Math.max(0, Math.min(0.99, (e.clientX - r.left) / r.width)); if (id === L.currentId && app.mode() === 'listen') app.seek(f); else playSong(id, { from: f }); }
    });
    $('#tracks').addEventListener('dblclick', e => { const li = e.target.closest('.trk'); if (li && !L.selecting && !e.target.closest('button')) playSong(li.dataset.id); });
    $('#tracks').addEventListener('keydown', e => { const c = e.target.closest('.t-chk'); if (c && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); toggleSel(c.closest('.trk').dataset.id, e.shiftKey); } });
    // anexar: botões, campo de arquivo e arrastar para qualquer lugar da Biblioteca
    const pick = () => $('#file').click();
    $('#btn-add').addEventListener('click', pick); $('#btn-add2').addEventListener('click', pick);
    $('#file').addEventListener('change', e => { importFiles([...e.target.files]); e.target.value = ''; });
    const sec = $('#sec-biblioteca'), dz = $('#drop');
    sec.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dz.classList.add('over'); } });
    sec.addEventListener('dragleave', e => { if (!sec.contains(e.relatedTarget)) dz.classList.remove('over'); });
    sec.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer?.files?.length) importFiles([...e.dataTransfer.files]); });
    $('#jobs').addEventListener('click', e => {
      const d = e.target.closest('[data-ev]');
      if (d) {
        const job = L.jobs.get(d.closest('.job')?.dataset.k); if (!job) return;
        const id = +d.dataset.ev; job.evAbertos ||= new Set();
        if (job.evAbertos.has(id)) job.evAbertos.delete(id); else job.evAbertos.add(id);
        renderJobs(); $(`#jobs [data-ev="${id}"]`)?.focus(); return;
      }
      const b = e.target.closest('[data-job]'); if (!b) return;
      const job = L.jobs.get(b.dataset.job); if (!job) return;
      if (b.dataset.a === 'dismiss') { L.jobs.delete(job.key); renderJobs(); }
      if (b.dataset.a === 'continue') {
        L.lib.continueImport(job.serverId).then(() => { job.state = 'run'; job.podeContinuar = false; job.msg = t('queued', { n: 1 }); renderJobs(); pollServer(job, Date.now()); }, e => toast(e.message));
        return;
      }
      if (b.dataset.a === 'steps') { job.aberto = !job.aberto; renderJobs(); $(`#jobs [data-job="${job.key}"][data-a="steps"]`)?.focus(); }
      if (b.dataset.a === 'retry') { L.jobs.delete(job.key); renderJobs(); if (job.files) importProject(job.files); else importFile(job.file); }
      if (b.dataset.a === 'manual') openManual(job);
    });
    // player
    $('#pb-play').addEventListener('click', togglePlayer);
    $('#pb-next').addEventListener('click', () => next(false));
    $('#pb-prev').addEventListener('click', prev);
    $('#pb-practice').addEventListener('click', () => practiceSong(L.currentId));
    $('#pb-shuffle').addEventListener('click', () => { L.shuffle = !L.shuffle; syncShuffle(); if (L.currentId) setQueue(L.currentId); });
    $('#pb-repeat').addEventListener('click', () => { L.repeat = { off: 'all', all: 'one', one: 'off' }[L.repeat]; syncRepeat(); });
    const pos = $('#pb-pos');
    pos.addEventListener('input', () => { L.seeking = true; const p = app.progress(); if (p) $('#pb-cur').textContent = fmt(p.total * pos.value / 1000); });
    pos.addEventListener('change', () => { L.seeking = false; const f = Math.min(0.999, pos.value / 1000); if (app.mode() === 'listen') app.seek(f); else if (L.currentId) app.seekIdle(f); tick(true); });
    setInterval(() => tick(false), 200);
  }
  function syncShuffle() { $('#pb-shuffle').setAttribute('aria-pressed', String(L.shuffle)); }
  function syncRepeat() {
    const b = $('#pb-repeat');
    b.setAttribute('aria-pressed', String(L.repeat !== 'off'));
    b.querySelector('.one').hidden = L.repeat !== 'one';
    const lbl = t(L.repeat === 'off' ? 'repOff' : L.repeat === 'all' ? 'repAll' : 'repOne');
    b.setAttribute('aria-label', lbl); b.title = lbl;
  }

  bind(); syncRepeat(); syncShuffle();
  $('#pb-pos').setAttribute('aria-label', t('position'));
  return {
    async start(lib) {
      L.lib = lib;
      await refresh();
      const last = app.store.get('lastSong', null);
      const first = (last && L.songs.has(last) && last) || byKind('mine')[0]?.id || null;
      if (first && first !== L.currentId) await loadSong(first);
      else if (!L.currentId) { L.currentId = app.currentSongId(); renderPlayerSong(); }
      refreshProvider();
      resumeServerJobs();
    },
    recarregar: () => L.lib ? refresh() : null,
    relang() { if (L.lib) renderAll(); syncRepeat(); $('#pb-pos').setAttribute('aria-label', t('position')); if (L.provider !== undefined) $('#omr-note').textContent = L.provider ? (L.provider.kind === 'server' ? t('aiServer') : t('aiArtifact')) : t('noAI'); },
    onListenEnd() { next(true); },
    togglePlayer, tick, toast, refreshProvider,
    currentId: () => L.currentId,
    setCurrent(id) { L.currentId = id; renderPlayerSong(); tick(true); }
  };
}
