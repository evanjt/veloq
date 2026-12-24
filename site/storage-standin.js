(function () {
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      window[name].getItem('veloq-probe');
      return;
    } catch {
      // Storage is refused here, so a stand-in below takes its place.
    }
    const held = {};
    const standIn = {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(held, key) ? held[key] : null;
      },
      setItem: function (key, value) {
        held[key] = String(value);
      },
      removeItem: function (key) {
        delete held[key];
      },
      clear: function () {
        held = {};
      },
      key: function (index) {
        return Object.keys(held)[index] || null;
      },
      get length() {
        return Object.keys(held).length;
      },
    };
    Object.defineProperty(window, name, { value: standIn, configurable: true });
  });
})();
