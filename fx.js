/* ARCEUS fx v2: inclinación 3D, foco de luz, revelado y ayudas de estado. Vanilla, sin dependencias. */
(function () {
  'use strict';
  var d = document, root = d.documentElement;
  var mq = function (q) { return window.matchMedia && matchMedia(q).matches; };
  var calm = mq('(prefers-reduced-motion: reduce)');
  var fine = mq('(hover: hover) and (pointer: fine)');
  var MAX = 8; // grados de inclinación

  root.classList.add('fx');

  // Revelado al hacer scroll
  var rev = d.querySelectorAll('.reveal');
  if (calm || !('IntersectionObserver' in window)) {
    for (var i = 0; i < rev.length; i++) rev[i].classList.add('is-in');
  } else {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    for (var j = 0; j < rev.length; j++) io.observe(rev[j]);
  }

  // Puntero: foco de luz (--mx --my) en .glass/.card e inclinación en .tilt. Una lectura de rect por entrada, escrituras en rAF.
  if (fine) {
    var cur = null, rect = null, px = 0, py = 0, raf = 0;
    var paint = function () {
      raf = 0;
      if (!cur || !rect) return;
      var x = px - rect.left, y = py - rect.top;
      cur.style.setProperty('--mx', x + 'px');
      cur.style.setProperty('--my', y + 'px');
      if (!calm && cur.classList.contains('tilt')) {
        var nx = x / rect.width - 0.5, ny = y / rect.height - 0.5;
        cur.style.setProperty('--ry', (nx * MAX * 2).toFixed(2) + 'deg');
        cur.style.setProperty('--rx', (-ny * MAX * 2).toFixed(2) + 'deg');
      }
    };
    d.addEventListener('pointerover', function (e) {
      if (e.pointerType === 'touch') return;
      var t = e.target.closest && e.target.closest('.glass, .card, .tilt');
      if (!t || t === cur) return;
      cur = t; rect = t.getBoundingClientRect();
      if (t.classList.contains('tilt')) t.classList.add('is-tilting');
    }, { passive: true });
    d.addEventListener('pointermove', function (e) {
      if (!cur) return;
      px = e.clientX; py = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
    }, { passive: true });
    d.addEventListener('pointerout', function (e) {
      if (!cur || (e.relatedTarget && cur.contains(e.relatedTarget))) return;
      cur.classList.remove('is-tilting');
      cur.style.setProperty('--rx', '0deg');
      cur.style.setProperty('--ry', '0deg');
      cur = rect = null;
    }, { passive: true });
    window.addEventListener('scroll', function () { rect = cur ? cur.getBoundingClientRect() : null; }, { passive: true });
  }

  // Ayudas de estado
  window.arceusFx = {
    copied: function (el, ms) {
      if (!el) return;
      clearTimeout(el._fxT);
      el.classList.add('is-copied');
      el._fxT = setTimeout(function () { el.classList.remove('is-copied'); }, ms || 1800);
    },
    loading: function (el, on) {
      if (!el) return;
      el.classList.toggle('is-loading', on !== false);
      if (on !== false) el.setAttribute('aria-busy', 'true'); else el.removeAttribute('aria-busy');
      if ('disabled' in el) el.disabled = on !== false;
    }
  };
})();
