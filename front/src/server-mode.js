// Tocata — modo servidor (tocata.m3d.pro): login, links de convite/redefinição de senha, troca obrigatória,
// seção Conta (perfil, senha, sessões ativas, turmas, administração de usuários e credenciais, auditoria, LGPD)
// e registro das práticas. A biblioteca de músicas e as playlists ficam em library.js / biblioteca.js.
const BASE = () => window.TOCATA_BASE || './';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let aoExigirTroca = null; // chamado quando o servidor responde que a senha precisa ser trocada
async function api(metodo, rota, corpo) {
  const r = await fetch(BASE() + rota.replace(/^\//, ''), { method: metodo, credentials: 'same-origin', headers: { 'X-Tocata': '1', ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 403 && j.trocar_senha) aoExigirTroca?.();
    throw Object.assign(new Error(j.erro || `Erro ${r.status}`), { status: r.status, dados: j });
  }
  return j;
}
const PAPEL = { root: 'Root', admin: 'Administrador', professor: 'Professor', aluno: 'Aluno' };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const quando = d => d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '–';
function aparelho(ua) {
  if (!ua) return 'Navegador desconhecido';
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ua.split(/[ /]/)[0];
  const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return so ? `${nav} · ${so}` : nav;
}
const ACOES = {
  login: 'Entrou', logout: 'Saiu', login_falhou: 'Senha errada', login_bloqueado: 'Tentou entrar bloqueado', conta_bloqueada: 'Conta bloqueada (tentativas)',
  conta_desbloqueada: 'Conta desbloqueada', cadastro: 'Criou a conta', usuario_criado: 'Criou usuário', convite_aceito: 'Aceitou o convite',
  senha_trocada: 'Trocou a senha', senha_troca_falhou: 'Errou a senha atual', senha_redefinida: 'Redefiniu a senha por link', link_senha_gerado: 'Gerou link de senha',
  link_senha_revogado: 'Revogou link de senha', sessoes_encerradas: 'Encerrou sessões', sessao_encerrada: 'Encerrou uma sessão', troca_de_senha_exigida: 'Exigiu troca de senha',
  usuario_editado: 'Editou usuário', perfil_editado: 'Editou o perfil', papel_alterado: 'Mudou papel', usuario_ativado: 'Ativou usuário', usuario_desativado: 'Desativou usuário',
  usuario_excluido: 'Excluiu usuário', conta_excluida: 'Conta excluída', dados_exportados: 'Exportou os dados', consentimento: 'Aceitou a política'
};

// janela modal acessível (mesmo visual das janelas da Biblioteca); "fixa" não fecha com Esc nem clique fora
function modal(html, { fixa = false, larga = false } = {}) {
  const prev = document.activeElement;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal${larga ? ' wide adm-modal' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  document.body.appendChild(bg);
  const box = bg.firstElementChild, h = box.querySelector('h2');
  if (h) { h.id = 'smh' + Math.random().toString(36).slice(2, 8); box.setAttribute('aria-labelledby', h.id); }
  const onKey = e => {
    if (e.key === 'Escape' && !fixa) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  };
  function close() { bg.remove(); document.removeEventListener('keydown', onKey, true); prev?.focus?.(); }
  document.addEventListener('keydown', onKey, true);
  if (!fixa) bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  setTimeout(() => (box.querySelector('[autofocus]') || box.querySelector('input, select') || box.querySelector('.primary') || box).focus());
  return { box, close };
}
async function copiar(texto, inp) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) { inp?.select(); try { return document.execCommand('copy'); } catch (e2) { return false; } }
}
// mostra o link de convite/redefinição para o administrador repassar (o servidor não envia e-mail)
function mostrarLink(link, nome) {
  const url = location.origin + link.caminho;
  const conv = link.tipo === 'convite';
  const m = modal(`<h2>${conv ? 'Convite criado' : 'Link de nova senha'}</h2>
    <p>Envie este link para <b>${esc(nome)}</b> por um canal seguro (mensagem direta, não em grupo). ${conv ? 'Ao abrir, a pessoa define a própria senha e aceita a política de privacidade.' : 'Ao abrir, a pessoa define uma senha nova; a senha antiga continua valendo até lá.'}</p>
    <label>Link de uso único<input class="inp copy-inp" readonly value="${esc(url)}"></label>
    <p class="muted">Vale até ${esc(quando(link.expira))} e só funciona uma vez. Este link não será mostrado de novo: se perder, gere outro (o anterior deixa de valer).</p>
    <p class="msg" role="status"></p>
    <div class="acts"><button class="ghost" data-x="fechar">Fechar</button><button class="primary" data-x="copiar" autofocus>Copiar link</button></div>`);
  const inp = m.box.querySelector('.copy-inp');
  inp.addEventListener('focus', () => inp.select());
  m.box.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'fechar') return m.close();
    m.box.querySelector('.msg').textContent = (await copiar(url, inp)) ? 'Link copiado.' : 'Não foi possível copiar: selecione o link e copie manualmente.';
  });
  return m;
}
const regraSenha = min => `Pelo menos ${min} caracteres. Uma frase curta é fácil de lembrar e difícil de adivinhar; evite senhas comuns, sequências e seu nome.`;

export async function initServer(app) {
  let sessao;
  try {
    const r = await fetch(BASE() + 'api/sessao', { credentials: 'same-origin' });
    if (!r.ok) return null;
    sessao = await r.json();
    if (!sessao || !('usuario' in sessao)) return null;
  } catch (e) { return null; }
  const srv = { user: sessao.usuario, pid: null, contato: sessao.contato || null };
  // "trancado": o app fica invisível (e fora do alcance do teclado e do leitor de tela) até login e troca obrigatória
  document.body.classList.add('server', 'trancado');
  injectStyles();
  aoExigirTroca = () => { if (srv.user && !document.querySelector('#troca-obrig')) { srv.user.trocar_senha = true; trocaObrigatoria(srv, app); } };
  const token = (location.hash.match(/(?:^#|&)definir-senha=([A-Za-z0-9_-]{30,60})/) || [])[1];
  if (token) {
    // o token sai da barra de endereço na hora (não fica no histórico nem é compartilhado por engano)
    history.replaceState(null, '', location.pathname + location.search);
    showLink(srv, app, token);
  } else if (!srv.user) showAuth(srv, app);
  else afterLogin(srv, app);
  srv.savePractice = async rec => {
    if (!srv.user || srv.user.trocar_senha) return;
    try { await api('POST', 'api/praticas', { ...rec, partitura_id: srv.pid }); } catch (e) { /* offline: segue local */ }
  };
  srv.markLoaded = id => { srv.pid = id || null; };
  return srv;
}

const LOGO = '<svg viewBox="0 0 40 40" width="48" height="48" aria-hidden="true"><rect width="40" height="40" rx="10" fill="#211a3d"/><rect x="7" y="8" width="6" height="16" rx="3" fill="#e5302b"/><rect x="17" y="13" width="6" height="12" rx="3" fill="#f6b21b"/><rect x="27" y="6" width="6" height="20" rx="3" fill="#1a8fd6"/><rect x="5" y="29" width="30" height="3" rx="1.5" fill="#fff"/></svg>';
function telaAuth(html) {
  const el = document.createElement('div');
  el.id = 'auth';
  el.innerHTML = `<div class="auth-card">${LOGO}<h1>Tocata</h1>${html}<div class="auth-flags"></div></div>`;
  document.body.appendChild(el);
  const fl = el.querySelector('.auth-flags');
  fl.innerHTML = document.querySelector('#flags')?.innerHTML || '';
  fl.addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) { document.querySelector(`#flags [data-lang=${b.dataset.lang}]`)?.click(); fl.innerHTML = document.querySelector('#flags').innerHTML; } });
  return el;
}

function showAuth(srv, app) {
  const el = telaAuth(`<p>Sua partitura em PDF vira playlist e estação de prática com correção nota a nota.</p>
    <div class="auth-tabs" role="tablist"><button data-m="entrar" aria-selected="true">Entrar</button><button data-m="criar" aria-selected="false">Criar conta</button></div>
    <form id="f-auth" novalidate>
      <label class="only-criar">Nome<input id="a-nome" autocomplete="name" maxlength="80"></label>
      <label><span class="lbl-login">E-mail ou usuário</span><input id="a-login" autocomplete="username" maxlength="254" required></label>
      <label>Senha<input id="a-senha" type="password" autocomplete="current-password" required aria-describedby="a-regra"></label>
      <p class="only-criar auth-hint" id="a-regra">${esc(regraSenha(8))}</p>
      <label class="only-criar">Código de teste (opcional)<input id="a-codigo" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="a-codigo-d"></label>
      <p class="only-criar auth-hint" id="a-codigo-d">Toda conta começa com 100 créditos de uso (tm3d). Com um código de teste, os créditos são renovados sempre que acabam.</p>
      <label class="only-criar consent"><input type="checkbox" id="a-lgpd"> <span>Li e aceito a <a href="${BASE()}privacidade" target="_blank" rel="noopener">política de privacidade</a>. Minhas partituras e resultados ficam guardados para eu acompanhar meu progresso; o áudio do microfone é analisado só no meu aparelho.</span></label>
      <p id="a-erro" role="alert"></p>
      <button class="primary" id="a-ok">Entrar</button>
      <button type="button" class="auth-link only-entrar" id="a-esqueci" aria-expanded="false">Esqueci a senha</button>
      <p class="auth-hint" id="a-esqueci-txt" hidden>Por segurança, a senha é redefinida por um link de uso único. Peça ao seu professor ou ao administrador da escola para gerar o link em <b>Conta → Usuários</b>.${srv.contato ? ` Contato: <a href="mailto:${esc(srv.contato)}">${esc(srv.contato)}</a>.` : ''}</p>
    </form>`);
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
  el.querySelector('#a-esqueci').addEventListener('click', e => { const p = el.querySelector('#a-esqueci-txt'); p.hidden = !p.hidden; e.currentTarget.setAttribute('aria-expanded', String(!p.hidden)); });
  el.querySelector('#f-auth').addEventListener('submit', async e => {
    e.preventDefault();
    const err = el.querySelector('#a-erro');
    err.textContent = '';
    const login = el.querySelector('#a-login').value.trim(), senha = el.querySelector('#a-senha').value;
    try {
      const r = modo === 'criar'
        ? await api('POST', 'api/auth/cadastro', { nome: el.querySelector('#a-nome').value.trim(), email: login, senha, consentimento: el.querySelector('#a-lgpd').checked, codigo: el.querySelector('#a-codigo').value.trim() })
        : await api('POST', 'api/auth/login', { login, senha });
      srv.user = r.usuario;
      el.remove();
      afterLogin(srv, app);
    } catch (ex) { err.textContent = ex.message; }
  });
}

// página aberta pelo link de convite ou de redefinição: a pessoa define a própria senha
async function showLink(srv, app, token) {
  const el = telaAuth('<p id="l-txt">Conferindo o link…</p><div id="l-corpo"></div>');
  const corpo = el.querySelector('#l-corpo'), txt = el.querySelector('#l-txt');
  let info;
  try { info = await api('POST', 'api/auth/link/consultar', { token }); } catch (ex) {
    txt.textContent = ex.message;
    corpo.innerHTML = '<button class="primary" id="l-voltar">Ir para o login</button>';
    corpo.querySelector('#l-voltar').addEventListener('click', () => { el.remove(); if (srv.user) afterLogin(srv, app); else showAuth(srv, app); });
    return;
  }
  const conv = info.tipo === 'convite';
  txt.innerHTML = `${conv ? 'Boas-vindas' : 'Olá'}, <b>${esc(info.nome)}</b>! ${conv ? 'Sua conta foi criada. Defina sua senha para começar.' : 'Defina sua nova senha.'}`;
  corpo.innerHTML = `<form id="f-auth" novalidate>
      <label>Login<input value="${esc(info.login)}" readonly autocomplete="username"></label>
      <label>Nova senha<input id="l-senha" type="password" autocomplete="new-password" required aria-describedby="l-regra"></label>
      <label>Repita a senha<input id="l-senha2" type="password" autocomplete="new-password" required></label>
      <p class="auth-hint" id="l-regra">${esc(regraSenha(info.senha_minima))}</p>
      ${info.precisa_consentimento ? `<label class="consent"><input type="checkbox" id="l-lgpd"> <span>Li e aceito a <a href="${BASE()}privacidade" target="_blank" rel="noopener">política de privacidade</a>. Minhas partituras e resultados ficam guardados para eu acompanhar meu progresso; o áudio do microfone é analisado só no meu aparelho.</span></label>` : ''}
      <p id="a-erro" role="alert"></p>
      <button class="primary">${conv ? 'Criar senha e entrar' : 'Salvar senha e entrar'}</button>
      <p class="auth-hint">O link vale até ${esc(quando(info.expira))} e só pode ser usado uma vez.</p>
    </form>`;
  el.classList.add('criar');
  corpo.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = corpo.querySelector('#a-erro'), s1 = corpo.querySelector('#l-senha').value;
    if (s1 !== corpo.querySelector('#l-senha2').value) { err.textContent = 'As duas senhas não são iguais.'; return; }
    try {
      await api('POST', 'api/auth/link/usar', { token, senha: s1, consentimento: corpo.querySelector('#l-lgpd')?.checked });
      location.reload(); // recomeça já com a nova sessão
    } catch (ex) { err.textContent = ex.message; }
  });
}

// senha inicial do root ou troca exigida pelo administrador: nada além da troca até ela acontecer
const liberar = () => document.body.classList.remove('trancado');
function trocaObrigatoria(srv, app) {
  document.body.classList.add('trancado');
  const min = srv.user.senha_minima || 8;
  const m = modal(`<h2>Troque sua senha</h2>
    <p>${srv.user.papel === 'root' ? 'Este é o primeiro acesso com a senha inicial.' : 'O administrador pediu que você troque a senha.'} Escolha uma senha nova para continuar.</p>
    <form id="troca-obrig" class="form-grid">
      <label>Senha atual<input id="to-atual" type="password" autocomplete="current-password" class="inp" required></label>
      <label>Nova senha<input id="to-nova" type="password" autocomplete="new-password" class="inp" required aria-describedby="to-regra"></label>
      <label>Repita a nova senha<input id="to-nova2" type="password" autocomplete="new-password" class="inp" required></label>
      <p class="muted" id="to-regra">${esc(regraSenha(min))}</p>
      <p class="erro" role="alert"></p>
      <div class="acts"><button type="button" class="ghost" data-x="sair">Sair</button><button class="primary">Trocar senha</button></div>
    </form>`, { fixa: true });
  m.box.querySelector('[data-x=sair]').addEventListener('click', async () => { await api('POST', 'api/auth/sair').catch(() => {}); location.reload(); });
  m.box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = m.box.querySelector('.erro'), nova = m.box.querySelector('#to-nova').value;
    if (nova !== m.box.querySelector('#to-nova2').value) { err.textContent = 'As duas senhas novas não são iguais.'; return; }
    try {
      await api('POST', 'api/auth/senha', { atual: m.box.querySelector('#to-atual').value, nova });
      srv.user.trocar_senha = false;
      m.close();
      liberar();
      app.setCoach('Senha trocada. Bons estudos!', 'good');
      srv.onLogin?.();
    } catch (ex) { err.textContent = ex.message; }
  });
}

function afterLogin(srv, app) {
  const u = srv.user;
  const chip = document.createElement('div');
  chip.className = 'user-chip';
  chip.innerHTML = `<button class="hd-ic" id="btn-cred" data-explica="ex_credits"></button>
    <span class="notif-w"><button class="hd-ic" id="btn-notif" aria-expanded="false" aria-controls="notif-pan" data-explica="ex_notif"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.8V3a1.5 1.5 0 0 0-3 0v1.2A7 7 0 0 0 5 11v5l-2 2v1h18v-1z" fill="currentColor"/></svg><em class="badge" id="notif-n"></em></button>
    <div class="notif-pan" id="notif-pan" role="region" aria-label="Notificações" hidden></div></span>
    <span class="uc-nome">${esc(u.nome)} · ${esc(PAPEL[u.papel] || u.papel)}</span><button class="ghost" id="btn-sair">Sair</button>`;
  document.querySelector('.top-r').appendChild(chip);
  chip.querySelector('#btn-sair').addEventListener('click', async () => { await api('POST', 'api/auth/sair').catch(() => {}); location.reload(); });
  avisos(srv, app, chip);
  // seção Conta (perfil, senha, sessões, turmas, administração, LGPD)
  const nav = document.querySelector('#nav');
  const b = document.createElement('button');
  b.dataset.sec = 'conta'; b.setAttribute('aria-current', 'false');
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-4.4 0-8 2.2-8 5v3h16v-3c0-2.8-3.6-5-8-5z" fill="currentColor"/></svg><span>${esc(app.t('navAccount'))}</span>`;
  nav.insertBefore(b, nav.querySelector('[data-sec=ajuda]'));
  const sec = document.createElement('section');
  sec.id = 'sec-conta'; sec.className = 'sec'; sec.tabIndex = -1; sec.hidden = true; sec.setAttribute('aria-labelledby', 'h-conta');
  sec.innerHTML = '<div class="page" id="conta"></div>';
  document.querySelector('#conteudo').appendChild(sec);
  app.on('section', name => { if (name === 'conta') renderConta(srv, app, sec.querySelector('#conta'), chip); });
  app.refreshOMR();
  if (u.trocar_senha) trocaObrigatoria(srv, app);
  else { liberar(); srv.onLogin?.(); }
}

// créditos (tm3d e estrelas) e notificações no cabeçalho; atualizados a cada 30 s
function avisos(srv, app, chip) {
  const bCred = chip.querySelector('#btn-cred'), bN = chip.querySelector('#btn-notif'), pan = chip.querySelector('#notif-pan');
  const num = x => Number(x || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  srv.mostrarCreditos = c => {
    if (!c) return;
    const est = c.estrelas ? `<span class="hd-est" aria-hidden="true">★${c.estrelas > 1 ? c.estrelas : ''}</span>` : '';
    bCred.innerHTML = `${est}<b>${c.ilimitado ? '∞' : num(c.saldo)}</b><small>tm3d</small>`;
    bCred.classList.toggle('baixo', !c.ilimitado && !c.promocional && c.saldo <= 10);
    bCred.setAttribute('aria-label', `${app.t('credits')}: ${c.ilimitado ? 'ilimitado' : num(c.saldo) + ' tm3d'}${c.estrelas ? `, ${c.estrelas} estrela(s)` : ''}${c.promocional ? ', conta de teste' : ''}`);
  };
  srv.mostrarCreditos(srv.user.creditos);
  let lista = [];
  const desenhar = () => {
    pan.innerHTML = `<h3>${esc(app.t('notifications'))}</h3>` + (lista.length ? `<ul>${lista.map(n => `<li class="${n.lida_em ? '' : 'nova'} n-${esc(n.tipo)}"><span>${esc(n.texto)}</span>${n.codigo ? ` <code>${esc(n.codigo)}</code>` : ''}<small>${esc(quando(n.quando))}</small></li>`).join('')}</ul>` : '<p class="muted">Nenhuma notificação.</p>');
  };
  async function atualizar() {
    try {
      const [n, s] = await Promise.all([api('GET', 'api/eu/notificacoes'), api('GET', 'api/sessao')]);
      if (n.notificacoes.some(x => x.tipo === 'importacao' && !x.lida_em && !lista.some(y => y.id === x.id)) && lista.length) app.recarregarBiblioteca?.();
      lista = n.notificacoes;
      const b = chip.querySelector('#notif-n'); b.textContent = n.nao_lidas ? (n.nao_lidas > 9 ? '9+' : n.nao_lidas) : '';
      bN.setAttribute('aria-label', `${app.t('notifications')}${n.nao_lidas ? ` (${n.nao_lidas} novas)` : ''}`);
      if (s.usuario) { srv.user.creditos = s.usuario.creditos; srv.mostrarCreditos(s.usuario.creditos); }
      if (!pan.hidden) desenhar();
    } catch (e) { /* offline: tenta de novo depois */ }
  }
  srv.atualizarAvisos = atualizar;
  bN.addEventListener('click', async e => {
    e.stopPropagation();
    const abrir = pan.hidden;
    pan.hidden = !abrir; bN.setAttribute('aria-expanded', String(abrir));
    if (abrir) { desenhar(); pan.tabIndex = -1; pan.focus(); if (lista.some(n => !n.lida_em)) { await api('POST', 'api/eu/notificacoes/lidas').catch(() => {}); chip.querySelector('#notif-n').textContent = ''; lista = lista.map(n => ({ ...n, lida_em: n.lida_em || 'agora' })); } }
  });
  document.addEventListener('click', e => { if (!pan.hidden && !pan.contains(e.target)) { pan.hidden = true; bN.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pan.hidden) { pan.hidden = true; bN.setAttribute('aria-expanded', 'false'); bN.focus(); } });
  bCred.addEventListener('click', () => { app.go?.('conta'); setTimeout(() => document.querySelector('#creditos')?.scrollIntoView({ block: 'start' }), 300); });
  atualizar(); setInterval(atualizar, 30e3);
}

async function renderConta(srv, app, el, chip) {
  const u = srv.user;
  const admin = ['admin', 'root'].includes(u.papel), prof = admin || u.papel === 'professor';
  el.innerHTML = '<p class="muted">Carregando…</p>';
  const prs = await api('GET', 'api/praticas').catch(() => ({ praticas: [], xp: 0 }));
  let html = `<h1 id="h-conta">${esc(u.nome)}</h1><p class="muted">${esc(PAPEL[u.papel])}${u.email ? ' · ' + esc(u.email) : ''}${u.usuario ? ' · usuário ' + esc(u.usuario) : ''} · ${prs.xp.toLocaleString('pt-BR')} XP no servidor</p>
  <p id="conta-msg" role="status" class="conta-msg"></p>
  <div><h2>Últimas práticas</h2>${prs.praticas.length ? `<table class="hist"><thead><tr><th>Peça</th><th>Compassos</th><th class="r">Precisão</th><th class="r">Estrelas</th></tr></thead><tbody>${prs.praticas.slice(0, 10).map(p => `<tr><td data-l="Peça">${esc(p.titulo)}</td><td data-l="Compassos">${esc(p.compassos)}</td><td class="r" data-l="Precisão">${Math.round(p.precisao * 100)}%</td><td class="r" data-l="Estrelas">${'★'.repeat(p.estrelas)}${'☆'.repeat(3 - p.estrelas)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhuma prática registrada ainda.</p>'}</div>`;
  html += `<h2 id="creditos" tabindex="-1">Créditos de uso (tm3d)</h2><div id="cred-box"><p class="muted">Carregando…</p></div>`;
  if (prof) html += `<h2>Turmas</h2><form id="f-turma" class="row"><label class="sr-only" for="t-nome">Nome da nova turma</label><input id="t-nome" placeholder="Nome da nova turma" maxlength="80" class="inp" style="max-width:360px"><button class="primary">Criar turma</button></form><div id="turmas"></div>`;
  if (admin) html += `<h2>Usuários e credenciais</h2>
    <form id="f-busca" class="row adm-bar" role="search">
      <label class="sr-only" for="ub-q">Buscar usuário</label><input id="ub-q" type="search" class="inp" placeholder="Buscar por nome, e-mail ou usuário" style="max-width:300px">
      <label class="sr-only" for="ub-papel">Papel</label><select id="ub-papel" class="inp" style="max-width:170px"><option value="">Todos os papéis</option>${['aluno', 'professor', 'admin', 'root'].map(p => `<option value="${p}">${PAPEL[p]}</option>`).join('')}</select>
      <label class="sr-only" for="ub-sit">Situação</label><select id="ub-sit" class="inp" style="max-width:200px"><option value="">Todas as situações</option><option value="ativo">Ativos</option><option value="inativo">Desativados</option><option value="pendente">Convite pendente</option><option value="bloqueado">Bloqueados</option></select>
      <button type="button" class="primary" id="btn-novo-u">Novo usuário</button>
    </form>
    <div id="usuarios" class="scroll"></div>
    <details id="aud"><summary>Auditoria recente</summary><div id="aud-lista"><p class="muted">Carregando…</p></div></details>
    <h2>Erros do sistema</h2>
    <p class="muted">O usuário recebe só o código (ex.: E00042); o detalhe técnico fica aqui.</p>
    <form id="f-erros" class="row adm-bar" role="search"><label class="sr-only" for="er-cod">Código do erro</label><input id="er-cod" class="inp" placeholder="Código (E00042)" style="max-width:200px" autocapitalize="characters"><label class="chk"><input type="checkbox" id="er-pend" checked> Só pendentes</label><button class="ghost">Buscar</button></form>
    <div id="erros-lista"></div>
    <h2>Créditos e códigos de teste</h2>
    <div id="adm-cred"></div>`;
  html += `<h2>Meus dados</h2>
    <form id="f-perfil" class="form-grid conta-form">
      <label>Nome<input id="p-nome" class="inp" maxlength="80" autocomplete="name" value="${esc(u.nome)}"></label>
      <label>E-mail<input id="p-email" type="email" class="inp" maxlength="254" autocomplete="email" value="${esc(u.email || '')}"></label>
      <label id="p-senha-l" hidden>Sua senha (para trocar o e-mail)<input id="p-senha" type="password" class="inp" autocomplete="current-password"></label>
      <div><button class="ghost">Salvar dados</button></div>
    </form>
    <h2>Senha</h2>
    <form id="f-senha" class="form-grid conta-form">
      <label>Senha atual<input id="s-atual" type="password" autocomplete="current-password" class="inp" required></label>
      <label>Nova senha<input id="s-nova" type="password" autocomplete="new-password" class="inp" required aria-describedby="s-regra"></label>
      <label>Repita a nova senha<input id="s-nova2" type="password" autocomplete="new-password" class="inp" required></label>
      <p class="muted" id="s-regra">${esc(regraSenha(u.senha_minima || 8))} Ao trocar, as suas outras sessões são encerradas.</p>
      <div><button class="ghost">Trocar senha</button></div>
    </form>
    <h2>Sessões ativas</h2>
    <p class="muted">Aparelhos e navegadores conectados à sua conta. Encerre os que você não reconhece e troque a senha.</p>
    <div id="sessoes"></div>
    <h2>Privacidade (LGPD)</h2>
    <div class="row" style="margin-top:10px"><button class="ghost" id="btn-export">Baixar meus dados (JSON)</button>${u.papel !== 'root' ? '<input id="del-senha" type="password" placeholder="Senha para excluir a conta" aria-label="Senha para excluir a conta" class="inp" style="max-width:260px"><button class="ghost danger" id="btn-del">Excluir minha conta</button>' : ''}</div>
    <p class="muted">Você pode pedir a qualquer momento seus dados, a correção ou a exclusão. <a href="${BASE()}privacidade" target="_blank" rel="noopener">Política de privacidade</a>.</p>`;
  el.innerHTML = html;
  const msg = (t, tom) => { const m = el.querySelector('#conta-msg'); m.textContent = t; m.dataset.tom = tom || ''; m.scrollIntoView?.({ block: 'nearest' }); };
  el.onclick = async e => {
    const b = e.target.closest('button[data-acao]'); if (!b) return;
    const id = b.dataset.id;
    try {
      if (b.dataset.acao === 'progresso') { const r = await api('GET', `api/turmas/${id}/progresso`); b.closest('.turma').querySelector('.prog').innerHTML = `<table class="hist"><thead><tr><th>Aluno</th><th class="r">Sessões</th><th class="r">Precisão média</th><th class="r">XP</th><th>Última</th></tr></thead><tbody>${r.alunos.map(a => `<tr><td data-l="Aluno">${esc(a.nome)}</td><td class="r" data-l="Sessões">${a.sessoes}</td><td class="r" data-l="Precisão">${a.precisao_media ?? '–'}%</td><td class="r" data-l="XP">${a.xp}</td><td data-l="Última">${a.ultima ? new Date(a.ultima).toLocaleDateString('pt-BR') : '–'}</td></tr>`).join('')}</tbody></table>`; }
      if (b.dataset.acao === 'atribuir') { if (!srv.pid) { msg('Escolha antes uma das suas músicas na Biblioteca (▶ ou Praticar).'); return; } await api('POST', `api/turmas/${id}/partituras`, { partitura_id: srv.pid }); msg(`«${app.getState().score?.title || 'Música'}» atribuída à turma.`, 'good'); renderTurmas(); }
      if (b.dataset.acao === 'sessao-fim') { const r = await api('DELETE', `api/eu/sessoes/${id}`); if (r.atual) return location.reload(); msg('Sessão encerrada.', 'good'); renderSessoes(); }
      if (b.dataset.acao === 'sessoes-outras') { const r = await api('POST', 'api/eu/sessoes/encerrar-outras'); msg(`${plural(r.encerradas, 'sessão encerrada', 'sessões encerradas')}.`, 'good'); renderSessoes(); }
      if (b.dataset.acao === 'gerir') gerirUsuario(+id);
      if (b.dataset.acao === 'resolver') { await api('POST', `api/admin/erros/${id}/resolver`); renderErros(); }
      if (b.dataset.acao === 'cod-off') { await api('DELETE', `api/admin/codigos/${encodeURIComponent(id)}`); renderAdmCreditos(); }
    } catch (ex) { msg(ex.message, 'bad'); }
  };

  async function renderTurmas() {
    const box = el.querySelector('#turmas'); if (!box) return;
    const { turmas } = await api('GET', 'api/turmas');
    box.innerHTML = turmas.length ? turmas.map(t => `<div class="turma"><b>${esc(t.nome)}</b> <span class="muted">${t.alunos.length} aluno(s) · ${t.partituras.map(p => esc(p.titulo)).join(', ') || 'sem partituras'}</span>
      <form class="row add-aluno" data-id="${t.id}"><input placeholder="E-mail ou usuário do aluno" aria-label="E-mail ou usuário do aluno" class="inp" style="max-width:280px" required><button class="ghost">Adicionar aluno</button><button type="button" class="ghost" data-acao="atribuir" data-id="${t.id}">Atribuir a música atual${srv.pid ? ` («${esc(app.getState().score?.title || '')}»)` : ''}</button><button type="button" class="ghost" data-acao="progresso" data-id="${t.id}">Ver progresso</button></form><div class="prog"></div></div>`).join('') : '<p class="muted">Nenhuma turma ainda.</p>';
    box.querySelectorAll('.add-aluno').forEach(f => f.addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', `api/turmas/${f.dataset.id}/alunos`, { login: f.querySelector('input').value.trim() }); renderTurmas(); } catch (ex) { msg(ex.message, 'bad'); } }));
  }

  async function renderSessoes() {
    const box = el.querySelector('#sessoes');
    const { sessoes } = await api('GET', 'api/eu/sessoes');
    box.innerHTML = `<table class="hist"><thead><tr><th>Aparelho</th><th>IP</th><th>Entrou</th><th>Último uso</th><th class="r"><span class="sr-only">Ação</span></th></tr></thead><tbody>${sessoes.map(s => `<tr><td data-l="Aparelho">${esc(aparelho(s.agente))}${s.atual ? ' <span class="st st-ok">esta sessão</span>' : ''}</td><td data-l="IP">${esc(s.ip || '–')}</td><td data-l="Entrou">${esc(quando(s.criado_em))}</td><td data-l="Último uso">${esc(quando(s.ultimo_uso))}</td><td class="r"><button class="ghost sm" data-acao="sessao-fim" data-id="${s.id}">${s.atual ? 'Sair daqui' : 'Encerrar'}</button></td></tr>`).join('')}</tbody></table>
      ${sessoes.length > 1 ? '<div class="row" style="margin-top:8px"><button class="ghost" data-acao="sessoes-outras">Encerrar todas as outras</button></div>' : ''}`;
  }

  // ----- créditos tm3d -----
  const num = (x, d = 2) => Number(x || 0).toLocaleString('pt-BR', { maximumFractionDigits: d });
  async function renderCreditos() {
    const c = await api('GET', 'api/eu/creditos');
    srv.mostrarCreditos?.({ saldo: c.saldo, usados: c.usados, estrelas: c.estrelas, promocional: c.promocional, ilimitado: c.ilimitado });
    el.querySelector('#cred-box').innerHTML = `<div class="cred-top">
        <div class="cred-n"><small>Saldo</small><b>${c.ilimitado ? '∞' : num(c.saldo)}</b><span>tm3d${c.ilimitado ? ' · administração sem limite' : ''}</span></div>
        <div class="cred-n"><small>Usados</small><b>${num(c.usados)}</b><span>tm3d desde o cadastro</span></div>
        <div class="cred-n"><small>Estrelas</small><b>${c.estrelas ? '★'.repeat(Math.min(c.estrelas, 10)) + (c.estrelas > 10 ? ' ×' + c.estrelas : '') : '–'}</b><span>uma a cada 100 tm3d usados</span></div>
        <div class="cred-n"><small>Média</small><b>${num(c.media_diaria)}</b><span>tm3d por dia · ${num(c.media_por_uso, 3)} por uso (${c.usos} usos)</span></div>
      </div>
      <p class="muted">${c.promocional ? `Conta de teste: os créditos são renovados com mais ${c.inicial} tm3d sempre que acabam${c.renovacoes ? ` (renovados ${c.renovacoes}×)` : ''}.` : `Toda conta começa com ${c.inicial} tm3d. Quando acabarem, peça uma recarga ao administrador.`}</p>
      ${c.por_recurso.length ? `<table class="hist"><thead><tr><th>Recurso</th><th class="r">Vezes</th><th class="r">Quantidade</th><th class="r">tm3d</th></tr></thead><tbody>${c.por_recurso.map(r => `<tr><td data-l="Recurso">${esc(r.nome)}</td><td class="r" data-l="Vezes">${r.vezes}</td><td class="r" data-l="Quantidade">${num(r.quantidade)}</td><td class="r" data-l="tm3d">${num(r.custo, 3)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum uso registrado ainda.</p>'}
      <details><summary>Quanto custa cada recurso</summary><p class="muted">Valores médios do que cada recurso consome da chave de API de IA e do servidor.</p><ul class="lista">${c.custos.map(x => `<li>${esc(x.nome)}: ${num(x.custo, 3)} tm3d${x.recurso === 'armazenamento_mb' ? ' por MB' : x.recurso === 'ia_pagina' ? ' por página' : ''}</li>`).join('')}</ul></details>
      ${c.ultimos.length ? `<details><summary>Últimos usos</summary><table class="hist"><tbody>${c.ultimos.map(r => `<tr><td data-l="Quando">${esc(quando(r.quando))}</td><td data-l="Recurso">${esc(r.nome)}</td><td data-l="Detalhe">${esc(r.detalhe || '')}</td><td class="r" data-l="tm3d">−${num(r.custo, 3)}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
  }
  async function renderErros() {
    const box = el.querySelector('#erros-lista'); if (!box) return;
    const qs = new URLSearchParams(); const cod = el.querySelector('#er-cod').value.trim();
    if (cod) qs.set('codigo', cod); else if (el.querySelector('#er-pend').checked) qs.set('pendentes', '1');
    const r = await api('GET', 'api/admin/erros?' + qs);
    box.innerHTML = `<p class="muted">${plural(r.pendentes, 'erro pendente', 'erros pendentes')}</p>` + (r.erros.length ? `<table class="hist"><thead><tr><th>Código</th><th>Quando</th><th>Usuário</th><th>Onde</th><th>O que houve</th><th class="r"><span class="sr-only">Ação</span></th></tr></thead><tbody>${r.erros.map(x => `<tr><td data-l="Código"><code>${esc(x.codigo)}</code></td><td data-l="Quando">${esc(quando(x.quando))}</td><td data-l="Usuário">${esc(x.usuario_nome || '–')}</td><td data-l="Onde">${esc(x.rota || '')}</td>
      <td data-l="O que houve">${esc(x.mensagem)}${x.detalhe ? `<details><summary>Detalhe</summary><pre class="err-det">${esc(x.detalhe)}</pre></details>` : ''}</td>
      <td class="r">${x.resolvido_em ? `<span class="st st-ok">Resolvido</span>` : `<button class="ghost sm" data-acao="resolver" data-id="${esc(x.codigo)}">Marcar resolvido</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum erro encontrado.</p>');
  }
  async function renderAdmCreditos() {
    const box = el.querySelector('#adm-cred'); if (!box) return;
    const [c, cods] = await Promise.all([api('GET', 'api/admin/creditos'), api('GET', 'api/admin/codigos')]);
    box.innerHTML = `${c.por_recurso.length ? `<table class="hist"><thead><tr><th>Recurso (todos os usuários)</th><th class="r">Vezes</th><th class="r">Quantidade</th><th class="r">tm3d</th></tr></thead><tbody>${c.por_recurso.map(r => `<tr><td data-l="Recurso">${esc(r.nome)}</td><td class="r" data-l="Vezes">${r.vezes}</td><td class="r" data-l="Quantidade">${num(r.quantidade)}</td><td class="r" data-l="tm3d">${num(r.custo, 3)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum consumo registrado ainda.</p>'}
      <p class="muted">Custos atuais: ${c.custos.map(x => `${esc(x.nome)} ${num(x.custo, 3)}`).join(' · ')} tm3d (variável TM3D_CUSTOS no servidor). Recarga de um usuário: Usuários → Gerenciar.</p>
      <h3>Códigos de teste</h3>
      <p class="muted">Quem se cadastra com um código de teste tem os créditos renovados (+100 tm3d) sempre que acabam.${cods.do_ambiente ? ` Há também ${cods.do_ambiente} código(s) definidos no servidor (TM3D_CODIGOS).` : ''}</p>
      <form id="f-codigo" class="row adm-bar"><label class="sr-only" for="cd-cod">Código</label><input id="cd-cod" class="inp" placeholder="Código (vazio = gerar)" maxlength="40" style="max-width:220px" autocapitalize="characters"><label class="sr-only" for="cd-max">Máximo de usos</label><input id="cd-max" type="number" min="1" class="inp" placeholder="Usos (vazio = sem limite)" style="max-width:220px"><button class="primary">Criar código</button></form>
      ${cods.codigos.length ? `<table class="hist"><thead><tr><th>Código</th><th class="r">Usos</th><th>Criado</th><th class="r"><span class="sr-only">Ação</span></th></tr></thead><tbody>${cods.codigos.map(x => `<tr><td data-l="Código"><code>${esc(x.codigo)}</code>${x.ativo ? '' : ' <span class="st st-off">Desativado</span>'}</td><td class="r" data-l="Usos">${x.usos}${x.max_usos ? ' / ' + x.max_usos : ''}</td><td data-l="Criado">${esc(quando(x.criado_em))}</td><td class="r">${x.ativo ? `<button class="ghost sm" data-acao="cod-off" data-id="${esc(x.codigo)}">Desativar</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum código criado.</p>'}`;
    box.querySelector('#f-codigo').addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await api('POST', 'api/admin/codigos', { codigo: box.querySelector('#cd-cod').value.trim(), max_usos: box.querySelector('#cd-max').value || null }); msg(`Código ${r.codigo} criado.`, 'good'); renderAdmCreditos(); } catch (ex) { msg(ex.message, 'bad'); }
    });
  }

  // ----- administração de usuários -----
  const situacao = x => [
    !x.ativo ? '<span class="st st-off">Desativado</span>' : '',
    x.pendente ? '<span class="st st-warn">Convite pendente</span>' : '',
    x.bloqueado ? '<span class="st st-bad">Bloqueado</span>' : '',
    x.trocar_senha ? '<span class="st st-warn">Troca de senha exigida</span>' : '',
    x.ativo && !x.pendente && !x.bloqueado && !x.trocar_senha ? '<span class="st st-ok">Ativo</span>' : ''
  ].join(' ');
  const gerivel = x => x.id !== u.id && x.papel !== 'root' && (x.papel !== 'admin' || u.papel === 'root');
  async function renderUsuarios() {
    const box = el.querySelector('#usuarios'); if (!box) return;
    const qs = new URLSearchParams();
    const q = el.querySelector('#ub-q').value.trim(), papel = el.querySelector('#ub-papel').value, sit = el.querySelector('#ub-sit').value;
    if (q) qs.set('q', q); if (papel) qs.set('papel', papel); if (sit) qs.set('situacao', sit);
    const { usuarios } = await api('GET', 'api/admin/usuarios' + (qs.toString() ? '?' + qs : ''));
    box.innerHTML = usuarios.length ? `<p class="muted">${plural(usuarios.length, 'usuário', 'usuários')}</p><table class="hist"><thead><tr><th>Nome</th><th>Login</th><th>Papel</th><th>Situação</th><th class="r">Créditos</th><th>Último acesso</th><th class="r"><span class="sr-only">Ação</span></th></tr></thead><tbody>${usuarios.map(x => `<tr>
      <td data-l="Nome">${esc(x.nome)}</td><td data-l="Login">${esc(x.email || '')}${x.email && x.usuario ? '<br>' : ''}${x.usuario ? `<span class="muted">${esc(x.usuario)}</span>` : ''}</td>
      <td data-l="Papel">${esc(PAPEL[x.papel])}</td><td data-l="Situação">${situacao(x)}</td><td class="r" data-l="Créditos">${['admin', 'root'].includes(x.papel) ? '∞' : `${num(x.creditos, 1)} tm3d`}${x.promocional ? ' <span class="st st-warn">teste</span>' : ''}</td><td data-l="Último acesso">${esc(quando(x.ultimo_login))}${x.sessoes ? ` <span class="muted">· ${plural(x.sessoes, 'sessão', 'sessões')}</span>` : ''}</td>
      <td class="r">${gerivel(x) ? `<button class="ghost sm" data-acao="gerir" data-id="${x.id}" aria-label="Gerenciar ${esc(x.nome)}">Gerenciar</button>` : `<button class="ghost sm" data-acao="gerir" data-id="${x.id}" aria-label="Ver ${esc(x.nome)}">Ver</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum usuário encontrado.</p>';
  }
  async function renderAuditoria() {
    const box = el.querySelector('#aud-lista'); if (!box) return;
    const { registros } = await api('GET', 'api/admin/auditoria?limite=100');
    box.innerHTML = `<table class="hist"><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th><th>IP</th></tr></thead><tbody>${registros.map(r => `<tr><td data-l="Quando">${esc(quando(r.quando))}</td><td data-l="Quem">${esc(r.usuario_nome || (r.usuario_id ? '#' + r.usuario_id : '–'))}</td><td data-l="Ação">${esc(ACOES[r.acao] || r.acao)}</td><td data-l="Detalhe">${esc(r.detalhe || '')}</td><td data-l="IP">${esc(r.ip || '')}</td></tr>`).join('')}</tbody></table>`;
  }
  function novoUsuario() {
    const m = modal(`<h2>Novo usuário</h2>
      <p class="muted">A pessoa recebe um link de convite para criar a própria senha e aceitar a política de privacidade. Para crianças sem e-mail, use só o nome de usuário.</p>
      <form class="form-grid">
        <label>Nome<input name="nome" class="inp" maxlength="80" required autofocus></label>
        <label>E-mail <span class="muted">(opcional se houver usuário)</span><input name="email" type="email" class="inp" maxlength="254"></label>
        <label>Usuário <span class="muted">(opcional se houver e-mail; 3–32 letras minúsculas, números, . _ -)</span><input name="usuario" class="inp" maxlength="32" pattern="[a-z0-9][a-z0-9._\\-]{2,31}" autocapitalize="none" spellcheck="false"></label>
        <label>Papel<select name="papel" class="inp">${['aluno', 'professor', ...(u.papel === 'root' ? ['admin'] : [])].map(p => `<option value="${p}">${PAPEL[p]}</option>`).join('')}</select></label>
        <p class="erro" role="alert"></p>
        <div class="acts"><button type="button" class="ghost" data-x="0">Cancelar</button><button class="primary">Criar e gerar convite</button></div>
      </form>`);
    m.box.querySelector('[data-x="0"]').addEventListener('click', () => m.close());
    m.box.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      try {
        const r = await api('POST', 'api/admin/usuarios', { nome: f.get('nome'), email: f.get('email'), usuario: f.get('usuario'), papel: f.get('papel') });
        m.close(); renderUsuarios(); mostrarLink(r.link, r.usuario.nome);
      } catch (ex) { m.box.querySelector('.erro').textContent = ex.message; }
    });
  }
  async function gerirUsuario(id) {
    let d;
    try { d = await api('GET', `api/admin/usuarios/${id}`); } catch (ex) { msg(ex.message, 'bad'); return; }
    const x = d.usuario, pode = gerivel(x);
    const dis = pode ? '' : ' disabled';
    const m = modal(`<h2>${esc(x.nome)}</h2>
      <p>${situacao(x)} <span class="muted">· criado em ${esc(quando(x.criado_em))} · último acesso ${esc(quando(x.ultimo_login))}${x.senha_trocada_em ? ` · senha definida em ${esc(quando(x.senha_trocada_em))}` : ''}</span></p>
      ${pode ? '' : `<p class="muted">${x.id === u.id ? 'Esta é a sua conta: altere seus dados nas seções abaixo de Conta.' : 'Somente leitura: você não tem permissão para alterar esta conta.'}</p>`}
      <div class="adm-cols">
        <form class="form-grid" id="g-dados">
          <h3>Dados e acesso</h3>
          <label>Nome<input name="nome" class="inp" maxlength="80" value="${esc(x.nome)}"${dis}></label>
          <label>E-mail<input name="email" type="email" class="inp" maxlength="254" value="${esc(x.email || '')}"${dis}></label>
          <label>Usuário<input name="usuario" class="inp" maxlength="32" value="${esc(x.usuario || '')}" autocapitalize="none" spellcheck="false"${dis}></label>
          <label>Papel<select name="papel" class="inp"${dis}>${(x.papel === 'root' ? ['root'] : ['aluno', 'professor', 'admin']).map(p => `<option value="${p}"${p === x.papel ? ' selected' : ''}${p === 'admin' && u.papel !== 'root' ? ' disabled' : ''}>${PAPEL[p]}</option>`).join('')}</select></label>
          <label class="chk"><input type="checkbox" name="ativo"${x.ativo ? ' checked' : ''}${dis}> Conta ativa (desativar encerra as sessões)</label>
          <label class="chk"><input type="checkbox" name="trocar_senha"${x.trocar_senha ? ' checked' : ''}${dis}> Exigir troca de senha no próximo acesso</label>
          <h3>Créditos (tm3d)</h3>
          <p class="muted">Saldo ${num(x.creditos)} · usados ${num(x.creditos_usados)} · ${Math.floor((x.creditos_usados || 0) / 100)} estrela(s)${x.codigo_teste ? ` · código ${esc(x.codigo_teste)}` : ''}${x.renovacoes ? ` · renovado ${x.renovacoes}×` : ''}</p>
          <label>Recarga ou ajuste (use negativo para descontar)<input name="creditos_ajuste" type="number" step="0.1" class="inp" placeholder="ex.: 100"${dis}></label>
          <label class="chk"><input type="checkbox" name="promocional"${x.promocional ? ' checked' : ''}${dis}> Conta de teste (renova 100 tm3d quando acaba)</label>
          ${pode ? '<div><button class="primary">Salvar</button></div>' : ''}
        </form>
        <div class="form-grid">
          <h3>Credenciais</h3>
          ${pode ? `<div class="row"><button class="ghost" data-g="link">${x.pendente ? 'Gerar novo convite' : 'Gerar link de nova senha'}</button>
            ${d.links.length ? '<button class="ghost" data-g="revogar">Revogar link pendente</button>' : ''}
            ${d.sessoes.length ? `<button class="ghost" data-g="sessoes">Encerrar ${plural(d.sessoes.length, 'sessão', 'sessões')}</button>` : ''}
            ${x.bloqueado ? '<button class="ghost" data-g="desbloquear">Desbloquear</button>' : ''}</div>` : ''}
          <p class="muted">${d.links.length ? d.links.map(l => `Link de ${l.tipo === 'convite' ? 'convite' : 'nova senha'} pendente até ${esc(quando(l.expira))}.`).join(' ') : 'Nenhum link pendente.'}${x.bloqueado ? ` Bloqueada até ${esc(quando(x.bloqueado_ate))} por excesso de senhas erradas.` : ''}</p>
          ${d.turmas.length ? `<p class="muted">Turmas: ${d.turmas.map(t => esc(t.nome)).join(', ')}</p>` : ''}
          <h3>Sessões ativas</h3>
          ${d.sessoes.length ? `<ul class="lista">${d.sessoes.map(s => `<li>${esc(aparelho(s.agente))} <span class="muted">· ${esc(s.ip || '')} · último uso ${esc(quando(s.ultimo_uso))}</span></li>`).join('')}</ul>` : '<p class="muted">Nenhuma.</p>'}
          ${pode ? `<details><summary class="danger">Excluir conta</summary><form id="g-excluir" class="form-grid"><p class="muted">Apaga definitivamente músicas, arquivos, playlists, práticas e vínculos (LGPD). Não dá para desfazer.</p><label>Sua senha, para confirmar<input name="senha" type="password" class="inp" autocomplete="current-password" required></label><div><button class="ghost danger">Excluir ${esc(x.nome)}</button></div></form></details>` : ''}
        </div>
      </div>
      <details><summary>Eventos recentes</summary><table class="hist"><tbody>${d.eventos.map(ev => `<tr><td data-l="Quando">${esc(quando(ev.quando))}</td><td data-l="Ação">${esc(ACOES[ev.acao] || ev.acao)}</td><td data-l="Detalhe">${esc(ev.detalhe || '')}</td><td data-l="IP">${esc(ev.ip || '')}</td></tr>`).join('') || '<tr><td class="muted">Nenhum.</td></tr>'}</tbody></table></details>
      <p class="erro" role="alert"></p>
      <div class="acts"><button class="ghost" data-g="fechar">Fechar</button></div>`, { larga: true });
    const err = t => { m.box.querySelector('.erro').textContent = t; };
    const reabrir = () => { m.close(); renderUsuarios(); gerirUsuario(id); };
    m.box.querySelector('#g-dados').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.currentTarget;
      try {
        await api('PATCH', `api/admin/usuarios/${id}`, { nome: f.nome.value, email: f.email.value, usuario: f.usuario.value, papel: f.papel.value, ativo: f.ativo.checked, trocar_senha: f.trocar_senha.checked, promocional: f.promocional.checked, ...(f.creditos_ajuste.value ? { creditos_ajuste: +f.creditos_ajuste.value } : {}) });
        msg(`Dados de ${f.nome.value} salvos.`, 'good'); reabrir();
      } catch (ex) { err(ex.message); }
    });
    m.box.querySelector('#g-excluir')?.addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', `api/admin/usuarios/${id}/excluir`, { senha: e.currentTarget.senha.value }); m.close(); msg(`Conta de ${x.nome} excluída.`, 'good'); renderUsuarios(); } catch (ex) { err(ex.message); }
    });
    m.box.addEventListener('click', async e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      try {
        if (b.dataset.g === 'fechar') return m.close();
        if (b.dataset.g === 'link') { const r = await api('POST', `api/admin/usuarios/${id}/link`, { encerrar_sessoes: true }); m.close(); renderUsuarios(); mostrarLink(r.link, x.nome); if (r.sessoes_encerradas) msg(`${x.nome}: ${plural(r.sessoes_encerradas, 'sessão encerrada', 'sessões encerradas')}.`); return; }
        if (b.dataset.g === 'revogar') { await api('DELETE', `api/admin/usuarios/${id}/link`); msg('Link revogado.', 'good'); }
        if (b.dataset.g === 'sessoes') { const r = await api('DELETE', `api/admin/usuarios/${id}/sessoes`); msg(`${plural(r.encerradas, 'sessão encerrada', 'sessões encerradas')}.`, 'good'); }
        if (b.dataset.g === 'desbloquear') { await api('POST', `api/admin/usuarios/${id}/desbloquear`); msg(`${x.nome} desbloqueado.`, 'good'); }
        reabrir();
      } catch (ex) { err(ex.message); }
    });
  }

  el.querySelector('#f-turma')?.addEventListener('submit', async e => { e.preventDefault(); try { await api('POST', 'api/turmas', { nome: el.querySelector('#t-nome').value }); el.querySelector('#t-nome').value = ''; renderTurmas(); } catch (ex) { msg(ex.message, 'bad'); } });
  if (admin) {
    let tmr;
    el.querySelector('#f-busca').addEventListener('submit', e => { e.preventDefault(); renderUsuarios(); });
    el.querySelector('#ub-q').addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(() => renderUsuarios().catch(ex => msg(ex.message, 'bad')), 250); });
    el.querySelectorAll('#ub-papel, #ub-sit').forEach(s => s.addEventListener('change', () => renderUsuarios().catch(ex => msg(ex.message, 'bad'))));
    el.querySelector('#btn-novo-u').addEventListener('click', novoUsuario);
    el.querySelector('#aud').addEventListener('toggle', e => { if (e.currentTarget.open) renderAuditoria().catch(ex => msg(ex.message, 'bad')); });
    el.querySelector('#f-erros').addEventListener('submit', e => { e.preventDefault(); renderErros().catch(ex => msg(ex.message, 'bad')); });
    el.querySelector('#er-pend').addEventListener('change', () => renderErros().catch(ex => msg(ex.message, 'bad')));
  }
  const pEmail = el.querySelector('#p-email');
  pEmail.addEventListener('input', () => { el.querySelector('#p-senha-l').hidden = pEmail.value.trim().toLowerCase() === (u.email || ''); });
  el.querySelector('#f-perfil').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const r = await api('PATCH', 'api/eu/perfil', { nome: el.querySelector('#p-nome').value, email: pEmail.value, senha: el.querySelector('#p-senha').value });
      Object.assign(srv.user, r.usuario);
      chip.querySelector('.uc-nome').textContent = `${r.usuario.nome} · ${PAPEL[r.usuario.papel] || r.usuario.papel}`;
      el.querySelector('#h-conta').textContent = r.usuario.nome;
      el.querySelector('#p-senha').value = ''; el.querySelector('#p-senha-l').hidden = true;
      msg('Dados salvos.', 'good');
    } catch (ex) { msg(ex.message, 'bad'); }
  });
  el.querySelector('#f-senha').addEventListener('submit', async e => {
    e.preventDefault();
    const nova = el.querySelector('#s-nova').value;
    if (nova !== el.querySelector('#s-nova2').value) { msg('As duas senhas novas não são iguais.', 'bad'); return; }
    try {
      const r = await api('POST', 'api/auth/senha', { atual: el.querySelector('#s-atual').value, nova });
      e.target.reset(); srv.user.trocar_senha = false;
      msg(`Senha trocada.${r.sessoes_encerradas ? ` ${plural(r.sessoes_encerradas, 'outra sessão encerrada', 'outras sessões encerradas')}.` : ''}`, 'good');
      renderSessoes();
    } catch (ex) { msg(ex.message, 'bad'); }
  });
  el.querySelector('#btn-export').addEventListener('click', async () => {
    const r = await fetch(BASE() + 'api/eu/exportar', { credentials: 'same-origin' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'tocata-meus-dados.json'; document.body.appendChild(a); a.click(); a.remove();
  });
  el.querySelector('#btn-del')?.addEventListener('click', async () => {
    try { await api('POST', 'api/eu/excluir', { senha: el.querySelector('#del-senha').value }); location.reload(); } catch (ex) { msg(ex.message, 'bad'); }
  });
  const falha = ex => msg(ex.message, 'bad');
  renderTurmas().catch(falha); renderUsuarios().catch(falha); renderSessoes().catch(falha); renderCreditos().catch(falha);
  if (admin) { renderErros().catch(falha); renderAdmCreditos().catch(falha); }
  if (location.hash === '#creditos') el.querySelector('#creditos')?.focus();
}

function injectStyles() {
  const s = document.createElement('style');
  s.textContent = `body.trancado>:not(#auth):not(.modal-bg):not(.loading){visibility:hidden!important}
body.trancado .modal-bg{background:radial-gradient(circle at 30% 20%,#2a2050,#100c20)}
#auth{position:fixed;inset:0;z-index:45;background:radial-gradient(circle at 30% 20%,#2a2050,#100c20);display:grid;place-items:center;padding:16px;overflow:auto}
.auth-card{width:min(100%,420px);background:#1b1534;border:1px solid #3b3360;border-radius:18px;padding:28px;color:#eeeaf7;display:grid;gap:12px}
.auth-card h1{font-size:40px}.auth-card p{margin:0;color:#b9afd6}.auth-card b{color:#eeeaf7}
.auth-tabs{display:flex;gap:6px}.auth-tabs button{flex:1;min-height:42px;border-radius:10px;border:1px solid #3b3360;background:none;color:#b9afd6;font-weight:600}
.auth-tabs button[aria-selected=true]{background:#f6b21b;color:#17122b;border-color:#f6b21b}
#f-auth{display:grid;gap:10px}#f-auth label{display:grid;gap:4px;font-size:14px;color:#b9afd6}
#f-auth input:not([type=checkbox]){min-height:44px;border-radius:10px;border:1px solid #3b3360;background:#221b3f;color:#fff;padding:0 12px;font-size:16px}
#f-auth input[readonly]{opacity:.75}
#f-auth .consent{grid-template-columns:auto 1fr;align-items:start;gap:8px;font-size:13px}#f-auth .consent input{width:18px;height:18px;margin-top:3px}
#f-auth a{color:#f6b21b}#auth:not(.criar) .only-criar{display:none}#auth.criar .only-entrar{display:none}#a-erro{color:#ff8a95;min-height:1.2em;font-size:14px}
.auth-hint{font-size:13px}.auth-link{background:none;border:0;color:#f6b21b;font-size:14px;text-decoration:underline;justify-self:center;min-height:40px}
.auth-flags{display:flex;gap:4px;justify-content:center}
.form-grid{display:grid;gap:10px}.form-grid label{display:grid;gap:4px;font-size:14px;font-weight:600}.form-grid label.chk{display:flex;gap:8px;align-items:center;font-weight:500;color:var(--ink)}
.form-grid label.chk input{width:18px;height:18px}.form-grid h3{font-size:17px;margin-top:4px}
.conta-form{max-width:460px}.conta-msg{min-height:1.3em;font-weight:600}.conta-msg[data-tom=good]{color:var(--good)}.conta-msg[data-tom=bad]{color:var(--bad)}
.modal .erro{color:var(--bad);min-height:1.2em;margin:0;font-size:14px}
.adm-bar{margin-bottom:10px}.adm-bar .inp{flex:1 1 160px}
.modal.adm-modal{width:min(920px,100%)}.adm-cols{display:grid;grid-template-columns:1fr 1fr;gap:28px;align-items:start}.adm-cols .form-grid{align-content:start}.adm-cols p,.adm-cols ul,.adm-cols .row{margin:0}@media(max-width:720px){.adm-cols{grid-template-columns:1fr}}
.st{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;margin:1px 0;white-space:nowrap;border:1px solid currentColor}
.st-ok{color:var(--good)}.st-bad{color:var(--bad)}.st-off{color:var(--muted)}.st-warn{background:var(--warn-bg);color:var(--warn-ink);border-color:transparent}
.lista{margin:0;padding-left:18px;font-size:14px;display:grid;gap:4px}
#aud{margin-top:14px}#aud summary,.modal details summary{cursor:pointer;font-weight:600;min-height:32px}
.copy-inp{font-family:ui-monospace,monospace;font-size:13px}
.hd-ic{position:relative;display:inline-flex;align-items:center;gap:4px;min-height:40px;min-width:40px;justify-content:center;border-radius:10px;border:1px solid #3b3360;background:#221b3f;color:#eeeaf7;padding:0 10px;font-size:14px}
.hd-ic:hover{border-color:#6a5ea0}.hd-ic small{color:#a9a1c8;font-size:11px}.hd-ic.baixo{border-color:#ff7a8a}.hd-ic.baixo b{color:#ff9aa5}
.hd-est{color:#f6b21b;font-weight:700}
.hd-ic .badge{position:absolute;top:-5px;right:-5px;font:700 10px/1 Inter,sans-serif;font-style:normal;background:var(--accent);color:#fff;border-radius:999px;padding:3px 5px}.hd-ic .badge:empty{display:none}
.notif-w{position:relative}
.notif-pan{position:absolute;right:0;top:calc(100% + 8px);z-index:30;width:min(360px,92vw);max-height:60vh;overflow:auto;background:var(--bg);color:var(--ink);border:1px solid var(--line2);border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,.35);padding:12px}
.notif-pan h3{font-size:16px;margin-bottom:8px}.notif-pan ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.notif-pan li{display:grid;gap:2px;padding:8px 10px;border-radius:10px;border:1px solid var(--line);font-size:14px}.notif-pan li.nova{border-color:var(--violet);background:color-mix(in srgb,var(--violet) 8%,var(--bg))}
.notif-pan li small{color:var(--muted);font-size:12px}.notif-pan code{font-weight:700}
.cred-top{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0}
.cred-n{border:1px solid var(--line);border-radius:14px;padding:12px;background:var(--panel);display:grid;gap:2px}.cred-n small{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.cred-n b{font:700 26px/1.1 Outfit,sans-serif;color:var(--ink)}.cred-n b:has(+span){}.cred-n span{font-size:13px;color:var(--muted)}
.err-det{white-space:pre-wrap;font-size:12px;max-height:240px;overflow:auto;background:var(--panel);padding:8px;border-radius:8px}
@media(max-width:720px){.uc-nome{display:none}}
`;
  document.head.appendChild(s);
}
