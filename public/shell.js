// Side menu shared by every screen: the logo shows / hides the page names (kept in this browser), names show on hover.
(() => {
  const app = document.querySelector('.app'), logo = document.querySelector('.side-logo');
  const set = on => { app.classList.toggle('side-exp', on); logo.setAttribute('aria-pressed', on); logo.title = on ? 'Hide page names' : 'Show page names'; };
  let exp = false; try { exp = !!localStorage.getItem('sideExp'); } catch { /* private mode */ }
  set(exp);
  let tip = null; const hide = () => { tip?.remove(); tip = null; };
  logo.onclick = () => { exp = !exp; set(exp); hide(); try { localStorage.setItem('sideExp', exp ? '1' : ''); } catch { /* private mode */ } };
  document.querySelectorAll('.nav-btn').forEach(a => {
    const show = () => {
      if (exp || innerWidth <= 760) return;
      hide(); const r = a.getBoundingClientRect(); tip = document.createElement('div'); tip.id = 'navTip'; tip.textContent = a.dataset.tip;
      tip.style.left = r.right + 8 + 'px'; tip.style.top = r.top + r.height / 2 + 'px'; document.body.append(tip);
    };
    a.onmouseenter = show; a.onmouseleave = hide;
  });
})();
