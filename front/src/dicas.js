// Tocata — dicas: ao passar o mouse (ou chegar pelo teclado) num recurso, aparece o nome dele; se o ponteiro fica
// mais tempo, a dica cresce com uma explicação e uma seta apontando para o recurso. Também abre/fecha os painéis
// suspensos da barra de controles (botão com aria-controls de um .pop).
const ROTULO_MS = 350, EXPLICA_MS = 1500;
const ALVOS = '[data-dica],[data-explica],.ic,.pb-ic,.ic-sm,.nav button,.tg';

export function initDicas(t) {
  const bal = document.createElement('div');
  bal.className = 'dica'; bal.id = 'dica'; bal.setAttribute('role', 'tooltip'); bal.hidden = true;
  bal.innerHTML = '<b></b><span></span><i class="seta"></i>';
  document.body.appendChild(bal);
  let alvo = null, t1 = 0, t2 = 0;

  const rotulo = el => (el.dataset.dica ? t(el.dataset.dica) : '') || el.getAttribute('aria-label') || el.dataset.rotulo || el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60);
  function posicionar(el) {
    const r = el.getBoundingClientRect(), b = bal.getBoundingClientRect(), m = 8;
    let x = r.left + r.width / 2 - b.width / 2;
    x = Math.max(m, Math.min(window.innerWidth - b.width - m, x));
    const cima = r.top - b.height - 12 >= m;
    bal.classList.toggle('baixo', !cima);
    bal.style.left = x + 'px';
    bal.style.top = (cima ? r.top - b.height - 12 : r.bottom + 12) + 'px';
    bal.style.setProperty('--sx', Math.max(14, Math.min(b.width - 14, r.left + r.width / 2 - x)) + 'px');
  }
  function mostrar(el, explicar) {
    if (!el.isConnected || el.closest('[hidden]')) return;
    const nome = rotulo(el), ex = explicar && el.dataset.explica ? t(el.dataset.explica) : '';
    if (!nome && !ex) return;
    bal.querySelector('b').textContent = nome;
    bal.querySelector('span').textContent = ex;
    bal.classList.toggle('explica', !!ex);
    bal.hidden = false; bal.classList.remove('on');
    posicionar(el);
    requestAnimationFrame(() => bal.classList.add('on'));
    el.setAttribute('aria-describedby', 'dica');
  }
  function esconder() {
    clearTimeout(t1); clearTimeout(t2);
    if (alvo) alvo.removeAttribute('aria-describedby');
    alvo = null; bal.hidden = true; bal.classList.remove('on');
  }
  function entrar(el, imediato) {
    if (el === alvo) return;
    esconder(); alvo = el;
    t1 = setTimeout(() => mostrar(el, false), imediato ? 0 : ROTULO_MS);
    if (el.dataset.explica) t2 = setTimeout(() => alvo === el && mostrar(el, true), EXPLICA_MS);
  }
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest?.(ALVOS);
    if (el) entrar(el, false); else if (alvo) esconder();
  });
  document.addEventListener('pointerout', e => { if (alvo && !alvo.contains(e.relatedTarget)) esconder(); });
  document.addEventListener('focusin', e => {
    const el = e.target.closest?.(ALVOS);
    if (el && e.target.matches(':focus-visible')) entrar(el, true); else esconder();
  });
  document.addEventListener('focusout', () => esconder());
  document.addEventListener('pointerdown', esconder, true);
  window.addEventListener('scroll', esconder, true);

  // painéis suspensos: um aberto por vez; fecha com Esc, clique fora ou ao abrir outro
  const fechar = (btn, foco) => { const p = document.getElementById(btn.getAttribute('aria-controls')); if (p) p.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (foco) btn.focus(); };
  const abertos = () => [...document.querySelectorAll('.pop-w > button[aria-expanded=true]')];
  document.addEventListener('click', e => {
    const btn = e.target.closest('.pop-w > button[aria-controls]');
    if (btn) {
      const abrir = btn.getAttribute('aria-expanded') !== 'true';
      abertos().forEach(b => fechar(b));
      if (abrir) {
        const p = document.getElementById(btn.getAttribute('aria-controls'));
        p.hidden = false; btn.setAttribute('aria-expanded', 'true'); esconder();
        p.querySelector('select,input,button')?.focus();
      }
      return;
    }
    if (!e.target.closest('.pop')) abertos().forEach(b => fechar(b));
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!bal.hidden) esconder();
    const b = abertos()[0];
    if (b) { e.stopPropagation(); fechar(b, true); }
  }, true);
}
