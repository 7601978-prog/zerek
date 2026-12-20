(function () {
  var proto = window.Element && window.Element.prototype;
  if (proto) {
    if (!proto.matches) proto.matches = proto.webkitMatchesSelector || proto.msMatchesSelector || function (selector) {
      var list = this.ownerDocument.querySelectorAll(selector);
      for (var i = 0; i < list.length; i++) if (list[i] === this) return true;
      return false;
    };
    if (!proto.closest) proto.closest = function (selector) {
      var node = this;
      while (node && node.nodeType === 1) {
        if (node.matches(selector)) return node;
        node = node.parentElement;
      }
      return null;
    };
    if (!proto.remove) proto.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };
  }
  if (!window.CSS || !window.CSS.supports || !window.CSS.supports("display", "grid")) {
    document.documentElement.className += " ft-legacy-layout";
  }
}());
