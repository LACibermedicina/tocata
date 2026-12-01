// Tocata — modo servidor (tocata.m3d.pro): login, LGPD, biblioteca, turmas, administração e registro das práticas
const BASE = () => window.TOCATA_BASE || './';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(metodo, rota, corpo) {
  const r = await fetch(BASE() + rota.replace(/^\//, ''), { method: metodo, credentials: 'same-origin', headers: { 'X-Tocata': '1', ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}
const PAPEL = { root: 'Root', admin: 'Administrador', professor: 'Professor', aluno: 'Aluno' };

export async function initServer(app) {
  let sessao;
  try {
    const r = await fetch(BASE() + 'api/sessao', { credentials: 'same-origin' });
    if (!r.ok) return null;
    sessao = await r.json();
    if (!sessao || !('usuario' in sessao)) return null;
  } catch (e) { return null; }
  const srv = { user: sessao.usuario, pid: null };
  document.body.classList.add('server');
  injectStyles();
  if (!srv.user) showAuth(srv, app); else afterLogin(srv, app);
  srv.savePractice = async rec => {
    if (!srv.user) return;
    try { await api('POST', 'api/praticas', { ...rec, partitura_id: srv.pid }); } catch (e) { /* offline: segue local */ }
  };
  srv.markLoaded = id => { srv.pid = id || null; };
  return srv;
}

function showAuth(srv, app) {
  const el = document.createElement('div');
  el.id = 'auth';
  el.innerHTML = `<div class="auth-card">
    <svg viewBox="0 0 40 40" width="48" height="48" aria-hidden="true"><rect width="40" height="40" rx="10" fill="#211a3d"/><rect x="7" y="8" width="6" height="16" rx="3" fill="#e5302b"/><rect x="17" y="13" width="6" height="12" rx="3" fill="#f6b21b"/><rect x="27" y="6" width="6" height="20" rx="3" fill="#1a8fd6"/><rect x="5" y="29" width="30" height="3" rx="1.5" fill="#fff"/></svg>
    <h1>Tocata</h1><p>Sua partitura em PDF vira playlist e estação de prática com correção nota a nota.</p>
    <div class="auth-tabs" role="tablist"><button data-m="entrar" aria-selected="true">Entrar</button><button data-m="criar" aria-selected="false">Criar conta</button></div>
    <form id="f-auth" novalidate>
      <label class="only-criar">Nome<input id="a-nome" autocomplete="name" maxlength="80"></label>
      <label><span class="lbl-login">E-mail ou usuário</span><input id="a-login" autocomplete="username" maxlength="254" required></label>
      <label>Senha<input id="a-senha" type="password" autocomplete="current-password" minlength="8" required></label>
      <label class="only-criar consent"><input type="checkbox" id="a-lgpd"> <span>Li e aceito a <a href="${BASE()}privacidade" target="_blank" rel="noopener">política de privacidade</a>. Minhas partituras e resultados ficam guardados para eu acompanhar meu progresso; o áudio do microfone é analisado só no meu aparelho.</span></label>
      <p id="a-erro" role="alert"></p>
      <button class="primary" id="a-ok">Entrar</button>
    </form>
    <div class="auth-flags"></div>
  </div>`;
  document.body.appendChild(el);
  const fl = el.querySelector('.auth-flags');
  fl.innerHTML = document.querySelector('#flags').innerHTML;
  fl.addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) { document.querySelector(`#flags [data-lang=${b.dataset.lang}]`)?.click(); fl.innerHTML = document.querySelector('#flags').innerHTML; } });
  let modo = 'entrar';
  const setModo = m => {
    modo = m;
    el.querySelectorAll('.auth-tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.m === m ? 'true' : 'false'));
    el.classList.toggle('criar', m === 'criar');
    el.querySelector('.lbl-login').textContent = m === 'criar' ? 'E-mail' : 'E-mail ou usuário';
    el.querySelector('#a-ok').textContent = m === 'criar' ? 'Criar conta' : 'Entrar';
    el.querySelector('#a-senha').autocomplete = m === 'criar' ? 'new-password' : 'current-password';
    el.querySelector('#a-erro').textContent = '';
  };
  el.querySelector('.auth-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setModo(b.dataset.m); });
  el.querySelector('#f-auth').addEventListener('submit', async e => {
    e.preventDefault();
    const err = el.querySelector('#a-erro');
    err.textContent = '';
    const login = el.querySelector('#a-login').value.trim(), senha = el.querySelector('#a-senha').value;
    try {
      const r = modo === 'criar'
        ? await api('POST', 'api/auth/cadastro', { nome: el.querySelector('#a-nome').value.trim(), email: login, senha, consentimento: el.querySelector('#a-lgpd').checked })
        : await api('POST', 'api/auth/login', { login, senha });
      srv.user = r.usuario;
      el.remove();
      afterLogin(srv, app);
    } catch (ex) { err.textContent = ex.message; }
  });
}

function afterLogin(srv, app) {
  const u = srv.user;
  const chip = document.createElement('div');
  chip.className = 'user-chip';
  chip.innerHTML = `<span>${esc(u.nome)} · ${esc(PAPEL[u.papel] || u.papel)}</span><button class="ghost" id="btn-sair">Sair</button>`;
  document.querySelector('.bar').appendChild(chip);
  chip.querySelector('#btn-sair').addEventListener('click', async () => { await api('POST', 'api/auth/sair').catch(() => {}); location.reload(); });
  // aba Conta
  const tabs = document.querySelector('.tabs');
  const tab = document.createElement('button');
  tab.className = 'tab'; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', 'false'); tab.textContent = 'Conta';
  tabs.appendChild(tab);
  const panel = document.createElement('section');
  panel.className = 'panel'; panel.hidden = true; panel.id = 'conta';
  document.querySelector('.lower').appendChild(panel);
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(x => x.setAttribute('aria-selected', x === tab ? 'true' : 'false'));
    document.querySelectorAll('.panel').forEach(p => { p.hidden = p !== panel; });
    renderConta(srv, app, panel);
  });
  document.querySelectorAll('.tab').forEach(x => { if (x !== tab) x.addEventListener('click', () => { panel.hidden = true; }); });
  // salvar partitura atual (aba Importar)
  const save = document.createElement('button');
  save.className = 'ghost'; save.textContent = 'Salvar na minha biblioteca'; save.style.marginLeft = '8px';
  document.querySelector('#btn-apply').after(save);
  save.addEventListener('click', async () => {
    const texto = document.querySelector('#editor').value, sc = app.getState().score;
    try {
      if (srv.pid) await api('PUT', `api/partituras/${srv.pid}`, { titulo: sc.title, compositor: sc.composer, texto });
      else { const r = await api('POST', 'api/partituras', { titulo: sc.title, compositor: sc.composer, texto, origem: app.getState().file ? 'importada' : 'editor' }); srv.pid = r.id; }
      app.setCoach('Partitura salva na sua biblioteca.', 'good');
    } catch (e) { app.setCoach(e.message, 'bad'); }
  });
  if (u.trocar_senha) app.setCoach('Primeiro acesso: troque a senha inicial na aba Conta.', 'bad');
  app.refreshOMR();
}

async function renderConta(srv, app, el) {
  const u = srv.user;
  el.innerHTML = '<p class="muted">Carregando…</p>';
  const [parts, prs] = await Promise.all([api('GET', 'api/partituras').catch(() => ({ minhas: [], da_turma: [] })), api('GET', 'api/praticas').catch(() => ({ praticas: [], xp: 0 }))]);
  let html = `<h2>${esc(u.nome)}</h2><p class="muted">${esc(PAPEL[u.papel])}${u.email ? ' · ' + esc(u.email) : ''} · ${prs.xp.toLocaleString('pt-BR')} XP no servidor</p>
  <div class="conta-grid"><div><h3>Minha biblioteca</h3>${listaPart(parts.minhas, true)}${parts.da_turma.length ? '<h3>Da minha turma</h3>' + listaPart(parts.da_turma, false) : ''}</div>
  <div><h3>Últimas práticas</h3>${prs.praticas.length ? `<table class="hist"><thead><tr><th>Peça</th><th>Compassos</th><th class="r">Precisão</th><th class="r">Estrelas</th></tr></thead><tbody>${prs.praticas.slice(0, 10).map(p => `<tr><td>${esc(p.titulo)}</td><td>${esc(p.compassos)}</td><td class="r">${Math.round(p.precisao * 100)}%</td><td class="r">${'★'.repeat(p.estrelas)}${'☆'.repeat(3 - p.estrelas)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhuma prática registrada ainda.</p>'}</div></div>`;
  if (['professor', 'admin', 'root'].includes(u.papel)) html += `<h3>Turmas</h3><form id="f-turma" class="row"><input id="t-nome" placeholder="Nome da nova turma" maxlength="80" class="inp"><button class="primary">Criar turma</button></form><div id="turmas"></div>`;
  if (['admin', 'root'].includes(u.papel)) html += `<h3>Usuários</h3><div id="usuarios" class="scroll"></div>`;
  html += `<h3>Segurança e privacidade (LGPD)</h3>
    <form id="f-senha" class="row"><input id="s-atual" type="password" placeholder="Senha atual" autocomplete="current-password" class="inp"><input id="s-nova" type="password" placeholder="Nova senha" autocomplete="new-password" class="inp"><button class="ghost">Trocar senha</button></form>
    <div class="row" style="margin-top:10px"><button class="ghost" id="btn-export">Baixar meus dados (JSON)</button>${u.papel !== 'root' ? '<input id="del-senha" type="password" placeholder="Senha para excluir a conta" class="inp"><button class="ghost danger" id="btn-del">Excluir minha conta</button>' : ''}</div>
    <p class="muted">Você pode pedir a qualquer momento seus dados, a correção ou a exclusão. <a href="${BASE()}privacidade" target="_blank" rel="noopener">Política de privacidade</a>.</p><p id="conta-msg" role="status"></p>`;
  el.innerHTML = html;
  const msg = t => { el.querySelector('#conta-msg').textContent = t; };
  el.addEventListener('click', async e => {
    const b = e.target.closest('button[data-acao]'); if (!b) return;
    const id = b.dataset.id;
    try {
      if (b.dataset.acao === 'abrir') { const p = await api('GET', `api/partituras/${id}`); app.loadText(p.texto, 'import'); srv.pid = p.dono_id === u.id ? p.id : null; window.scrollTo({ top: 0, behavior: 'smooth' }); }
      if (b.dataset.acao === 'excluir' && window.confirm?.('Excluir esta partitura?') !== false) { await api('DELETE', `api/partituras/${id}`); renderConta(srv, app, el); }
      if (b.dataset.acao === 'progresso') { const r = await api('GET', `api/turmas/${id}/progresso`); b.closest('.turma').querySelector('.prog').innerHTML = `<table class="hist"><thead><tr><th>Aluno</th><th class="r">Sessões</th><th class="r">Precisão média</th><th class="r">XP</th><th>Última</th></tr></thead><tbody>${r.alunos.map(a => `<tr><td>${esc(a.nome)}</td><td class="r">${a.sessoes}</td><td class="r">${a.precisao_media ?? '–'}%</td><td class="r">${a.xp}</td><td>${a.ultima ? new Date(a.ultima).toLocaleDateString('pt-BR') : '–'}</td></tr>`).join('')}</tbody></table>`; }
      if (b.dataset.acao === 'atribuir') { if (!srv.pid) { msg('Salve a partitura atual na biblioteca antes de atribuí-la.'); return; } await api('POST', `api/turmas/${id}/partituras`, { partitura_id: srv.pid }); msg('Partitura atribuída à turma.'); renderTurmas(); }
    } catch (ex) { msg(ex.message); }
  }, { once: false });
  async function renderTurmas() {
    const box = el.querySelector('#turmas'); if (!box) return;
    const { turmas } = await api('GET', 'api/turmas');
    box.innerHTML = turmas.length ? turmas.map(t => `<div class="turma"><b>${esc(t.nome)}</b> <span class="muted">${t.alunos.length} aluno(s) · ${t.partituras.map(p => esc(p.titulo)).join(', ') || 'sem partituras'}</span>
      <form class="row add-aluno" data-id="${t.id}"><input type="email" placeholder="E-mail do aluno" class="inp" required><button class="ghost">Adicionar aluno</button><button type="button" class="ghost" data-acao="atribuir" data-id="${t.id}">Atribuir partitura atual</button><button type="button" class="ghost" data-acao="progresso" data-id="${t.id}">Ver progresso</button></form><div class="prog"></div></div>`).join('') : '<p class="muted">Nenhuma turma ainda.</p>';
    box.querySelectorAll('.add-aluno').forEach(f => f.addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', `api/turmas/${f.dataset.id}/alunos`, { email: f.querySelector('input').value.trim() }); renderTurmas(); } catch (ex) { msg(ex.message); } }));
  }
  async function renderUsuarios() {
    const box = el.querySelector('#usuarios'); if (!box) return;
    const { usuarios } = await api('GET', 'api/admin/usuarios');
    box.innerHTML = `<table class="hist"><thead><tr><th>Nome</th><th>E-mail / usuário</th><th>Papel</th><th>Ativo</th></tr></thead><tbody>${usuarios.map(x => `<tr><td>${esc(x.nome)}</td><td>${esc(x.email || x.usuario)}</td><td>${x.papel === 'root' ? 'Root' : `<select data-uid="${x.id}" class="papel">${['aluno', 'professor', 'admin'].map(p => `<option value="${p}"${p === x.papel ? ' selected' : ''}${p === 'admin' && u.papel !== 'root' ? ' disabled' : ''}>${PAPEL[p]}</option>`).join('')}</select>`}</td><td>${x.papel === 'root' ? '–' : `<input type="checkbox" data-uid="${x.id}" class="ativo"${x.ativo ? ' checked' : ''} aria-label="Ativo">`}</td></tr>`).join('')}</tbody></table>`;
    box.querySelectorAll('.papel').forEach(s => s.addEventListener('change', async () => { try { await api('PATCH', `api/admin/usuarios/${s.dataset.uid}`, { papel: s.value }); msg('Papel atualizado.'); } catch (ex) { msg(ex.message); renderUsuarios(); } }));
    box.querySelectorAll('.ativo').forEach(c => c.addEventListener('change', async () => { try { await api('PATCH', `api/admin/usuarios/${c.dataset.uid}`, { ativo: c.checked }); } catch (ex) { msg(ex.message); renderUsuarios(); } }));
  }
  el.querySelector('#f-turma')?.addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', 'api/turmas', { nome: el.querySelector('#t-nome').value }); el.querySelector('#t-nome').value = ''; renderTurmas(); } catch (ex) { msg(ex.message); } });
  el.querySelector('#f-senha').addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', 'api/auth/senha', { atual: el.querySelector('#s-atual').value, nova: el.querySelector('#s-nova').value }); msg('Senha trocada.'); srv.user.trocar_senha = false; } catch (ex) { msg(ex.message); } });
  el.querySelector('#btn-export').addEventListener('click', async () => {
    const r = await fetch(BASE() + 'api/eu/exportar', { credentials: 'same-origin' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'tocata-meus-dados.json'; document.body.appendChild(a); a.click(); a.remove();
  });
  el.querySelector('#btn-del')?.addEventListener('click', async () => {
    try { await api('POST', 'api/eu/excluir', { senha: el.querySelector('#del-senha').value }); location.reload(); } catch (ex) { msg(ex.message); }
  });
  renderTurmas(); renderUsuarios();
}
function listaPart(arr, minhas) {
  if (!arr.length) return '<p class="muted">Nenhuma partitura salva. Importe ou edite uma e use "Salvar na minha biblioteca".</p>';
  return `<ul class="lib">${arr.map(p => `<li><span><b>${esc(p.titulo)}</b><small>${esc(p.compositor || '')}${p.turma ? ' · ' + esc(p.turma) : ''}</small></span><button class="ghost" data-acao="abrir" data-id="${p.id}">Abrir</button>${minhas ? `<button class="ghost" data-acao="excluir" data-id="${p.id}">Excluir</button>` : ''}</li>`).join('')}</ul>`;
}
function injectStyles() {
  const s = document.createElement('style');
  s.textContent = `#auth{position:fixed;inset:0;z-index:8;background:radial-gradient(circle at 30% 20%,#2a2050,#100c20);display:grid;place-items:center;padding:16px;overflow:auto}
.auth-card{width:min(100%,420px);background:#1b1534;border:1px solid #3b3360;border-radius:18px;padding:28px;color:#eeeaf7;display:grid;gap:12px}
.auth-card h1{font-size:40px}.auth-card p{margin:0;color:#b9afd6}
.auth-tabs{display:flex;gap:6px}.auth-tabs button{flex:1;min-height:42px;border-radius:10px;border:1px solid #3b3360;background:none;color:#b9afd6;font-weight:600}
.auth-tabs button[aria-selected=true]{background:#f6b21b;color:#17122b;border-color:#f6b21b}
#f-auth{display:grid;gap:10px}#f-auth label{display:grid;gap:4px;font-size:14px;color:#b9afd6}
#f-auth input:not([type=checkbox]){min-height:44px;border-radius:10px;border:1px solid #3b3360;background:#221b3f;color:#fff;padding:0 12px;font-size:16px}
#f-auth .consent{grid-template-columns:auto 1fr;align-items:start;gap:8px;font-size:13px}#f-auth .consent input{width:18px;height:18px;margin-top:3px}
#f-auth a{color:#f6b21b}#auth:not(.criar) .only-criar{display:none}#a-erro{color:#ff8a95;min-height:1.2em;font-size:14px}
.auth-flags{display:flex;gap:4px;justify-content:center}
.user-chip{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--sink-muted)}.user-chip .ghost{background:#221b3f;color:#eeeaf7;border-color:#3b3360}
.conta-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
.lib{list-style:none;margin:0;padding:0;display:grid;gap:6px}.lib li{display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.lib li span{flex:1;display:flex;flex-direction:column}.lib small{color:var(--muted)}
.inp{min-height:40px;border-radius:10px;border:1px solid var(--line);padding:0 10px;font-size:16px;background:var(--bg)}
.turma{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:8px 0;display:grid;gap:8px}
.danger{color:var(--bad);border-color:var(--bad)}
@media(max-width:720px){.conta-grid{grid-template-columns:minmax(0,1fr)}}`;
  document.head.appendChild(s);
}
