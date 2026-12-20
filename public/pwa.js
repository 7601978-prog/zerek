/* Shared install experience. Standalone game only; portal owns the embedded frame. */
(function () {
  var portal = window.top !== window.self || /\.funtech\.kz$/.test(location.hostname);
  var supported = 'serviceWorker' in navigator && /^https?:$/.test(location.protocol);
  if (portal) {
    if (supported && /\.funtech\.kz$/.test(location.hostname)) {
      navigator.serviceWorker.getRegistrations().then(function (registrations) {
        registrations.forEach(function (registration) {
          if (registration.scope === new URL('/', location.href).href) registration.unregister();
        });
      }).catch(function () {});
    }
    return;
  }
  if (!supported) return;
  var promptEvent = null;
  var installed = function () {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches ||
      matchMedia('(display-mode: fullscreen)').matches;
  };
  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var words = {
    kk: ['Орнату', 'Safari: Бөлісу → Басты экранға қосу.'],
    ru: ['Установить игру', 'Safari: Поделиться → На экран Домой → Добавить.'],
    en: ['Install game', 'Safari: Share → Add to Home Screen → Add.']
  };
  function strings() { return words[document.documentElement.lang] || words.ru; }
  function update() {
    document.querySelectorAll('[data-pwa-install]').forEach(function (button) {
      if (button.textContent !== strings()[0]) button.textContent = strings()[0];
      var hidden = installed() || (!promptEvent && !ios);
      if (button.hidden !== hidden) button.hidden = hidden;
      button.style.display = hidden ? 'none' : '';
    });
  }
  addEventListener('beforeinstallprompt', function (event) {
    // Leave the browser's own install affordance available even on a game-only screen.
    if (document.querySelector('[data-pwa-install]')) event.preventDefault();
    promptEvent = event;
    update();
  });
  addEventListener('appinstalled', function () { promptEvent = null; update(); });
  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('[data-pwa-install]');
    if (!button) return;
    if (promptEvent) {
      var current = promptEvent;
      promptEvent = null;
      Promise.resolve(current.prompt()).catch(function () {});
      update();
    } else if (ios) {
      var tip = button.parentElement.querySelector('[data-pwa-tip]');
      if (!tip) {
        tip = document.createElement('p');
        tip.setAttribute('data-pwa-tip', '');
        tip.setAttribute('role', 'status');
        button.insertAdjacentElement('afterend', tip);
      }
      tip.textContent = strings()[1];
    }
  });
  function start() {
    update();
    if ('MutationObserver' in window) {
      new MutationObserver(update).observe(document.body, { childList: true, subtree: true });
    }
    var worker = new URL('./sw.js', location.origin + '/');
    // The standalone game sites publish the game at their own root.
    navigator.serviceWorker.register(worker.href).then(function () {
      return navigator.serviceWorker.ready;
    }).then(function () {
      document.documentElement.setAttribute('data-pwa-ready', 'true');
    }).catch(function () {});
  }
  if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
})();
