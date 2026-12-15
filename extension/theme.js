// Тема: light | dark | auto (по системе). Выбор хранится в localStorage расширения.
(function () {
  var KEY = 'ad_theme';
  function get() { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } }
  function apply(t) {
    var r = document.documentElement;
    if (t === 'light' || t === 'dark') r.setAttribute('data-theme', t); else r.removeAttribute('data-theme');
  }
  function mark(t) {
    var bs = document.querySelectorAll('[data-theme-set]');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-theme-set') === t);
  }
  function set(t) { try { localStorage.setItem(KEY, t); } catch (e) {} apply(t); mark(t); }
  apply(get());
  document.addEventListener('DOMContentLoaded', function () {
    mark(get());
    var bs = document.querySelectorAll('[data-theme-set]');
    for (var i = 0; i < bs.length; i++) bs[i].addEventListener('click', function (e) { set(e.currentTarget.getAttribute('data-theme-set')); });
  });
})();
