/**
 * Generates the self-contained CSP-safe & Electron-sandbox-safe DOM i18n runtime script
 * that is injected into Antigravity 2.0's preload.js or IDE's workbench.html.
 */
export function generateRuntimeScript(dictionary, { version = '1.0.1', targetType = 'app' } = {}) {
  const exactJson = JSON.stringify(dictionary.exact || {});
  const patternsJson = JSON.stringify(dictionary.patterns || []);

  return `/* ANTIGRAVITY_CN_RUNTIME v${version} (${targetType}) */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__ANTIGRAVITY_CN_LOADED__) return;
  window.__ANTIGRAVITY_CN_LOADED__ = true;

  var EXACT = ${exactJson};
  var RAW_PATTERNS = ${patternsJson};
  var PATTERNS = [];
  for (var i = 0; i < RAW_PATTERNS.length; i++) {
    try {
      PATTERNS.push({
        re: new RegExp(RAW_PATTERNS[i].pattern, 'i'),
        rep: RAW_PATTERNS[i].replacement,
      });
    } catch (_) {}
  }

  // Case-insensitive exact lookup index
  var EXACT_LOWER = Object.create(null);
  var exactKeys = Object.keys(EXACT);
  for (var k = 0; k < exactKeys.length; k++) {
    var key = exactKeys[k];
    var lower = key.toLowerCase();
    if (!(lower in EXACT_LOWER)) {
      EXACT_LOWER[lower] = EXACT[key];
    }
  }

  var SKIP_TAGS = {
    SCRIPT: 1,
    STYLE: 1,
    NOSCRIPT: 1,
    CODE: 1,
    PRE: 1,
    KBD: 1,
    SAMP: 1,
    TEXTAREA: 1,
    INPUT: 1,
    SVG: 1,
    MATH: 1,
  };

  var SKIP_SELECTOR =
    'code, pre, textarea, .monaco-editor, .cm-editor, .xterm, .terminal, [contenteditable="true"], [data-ag-cn-skip="true"]';

  var ATTRS = ['placeholder', 'title', 'aria-label', 'data-tooltip'];
  var originalTextMap = new WeakMap();
  var originalAttrMap = new WeakMap();
  var observedRoots = new WeakSet();
  var enabled = true;
  var translatedCount = 0;

  function translateDuration(str) {
    return str
      .replace(/(\\d+)\\s*days?/gi, '$1 天')
      .replace(/(\\d+)\\s*hours?/gi, '$1 小时')
      .replace(/(\\d+)\\s*minutes?/gi, '$1 分钟')
      .replace(/(\\d+)\\s*seconds?/gi, '$1 秒')
      .replace(/,\\s*/g, ' ');
  }

  function translateText(raw) {
    if (!raw || typeof raw !== 'string') return null;
    if (raw.length > 480) return null;
    var trimmed = raw.trim();
    if (!trimmed) return null;
    if (/[\\u4e00-\\u9fff]/.test(trimmed)) return null;

    var normalized = trimmed.replace(/\\s+/g, ' ');
    var translated = null;
    if (Object.prototype.hasOwnProperty.call(EXACT, trimmed)) {
      translated = EXACT[trimmed];
    } else if (Object.prototype.hasOwnProperty.call(EXACT, normalized)) {
      translated = EXACT[normalized];
    } else if (normalized.length >= 3 && Object.prototype.hasOwnProperty.call(EXACT_LOWER, normalized.toLowerCase())) {
      translated = EXACT_LOWER[normalized.toLowerCase()];
    } else {
      for (var p = 0; p < PATTERNS.length; p++) {
        if (PATTERNS[p].re.test(normalized)) {
          translated = normalized.replace(PATTERNS[p].re, PATTERNS[p].rep);
          if (translated.indexOf('{{DURATION:') !== -1) {
            translated = translated.replace(/\\{\\{DURATION:([^}]+)\\}\\}/g, function (_, d) {
              return translateDuration(d);
            });
          }
          break;
        }
      }
    }

    if (!translated || translated === trimmed) return null;
    var leadMatch = raw.match(/^\\s*/);
    var trailMatch = raw.match(/\\s*$/);
    return (leadMatch ? leadMatch[0] : '') + translated + (trailMatch ? trailMatch[0] : '');
  }

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS[el.tagName]) return true;
    try {
      if (el.closest && el.closest(SKIP_SELECTOR)) return true;
    } catch (_) {}
    return false;
  }

  function processTextNode(node) {
    if (!enabled || !node || node.nodeType !== 3) return;
    var parent = node.parentElement;
    if (parent && shouldSkipElement(parent)) return;
    var current = node.nodeValue;
    var next = translateText(current);
    if (next !== null && next !== current) {
      if (!originalTextMap.has(node)) {
        originalTextMap.set(node, current);
      }
      node.nodeValue = next;
      translatedCount++;
    }
  }

  function processElementAttrs(el) {
    if (!enabled || !el || el.nodeType !== 1) return;
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
    try {
      if (el.closest && el.closest('.monaco-editor, .xterm, [data-ag-cn-skip="true"]')) return;
    } catch (_) {}

    for (var a = 0; a < ATTRS.length; a++) {
      var attr = ATTRS[a];
      if (!el.hasAttribute(attr)) continue;
      var val = el.getAttribute(attr);
      var next = translateText(val);
      if (next !== null && next !== val) {
        var saved = originalAttrMap.get(el);
        if (!saved) {
          saved = {};
          originalAttrMap.set(el, saved);
        }
        if (!(attr in saved)) saved[attr] = val;
        el.setAttribute(attr, next);
        translatedCount++;
      }
    }
  }

  var pendingNodes = new Set();
  var scheduled = false;

  function observeRoot(root) {
    if (!root || observedRoots.has(root) || typeof MutationObserver !== 'function') return;
    observedRoots.add(root);
    try {
      var observer = new MutationObserver(function (mutations) {
        if (!enabled) return;
        for (var m = 0; m < mutations.length; m++) {
          var mut = mutations[m];
          if (mut.type === 'characterData') {
            enqueue(mut.target);
          } else if (mut.type === 'attributes') {
            processElementAttrs(mut.target);
          } else if (mut.type === 'childList') {
            for (var n = 0; n < mut.addedNodes.length; n++) {
              enqueue(mut.addedNodes[n]);
            }
          }
        }
      });
      observer.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRS,
      });
    } catch (_) {}
  }

  function walkSubtree(root) {
    if (!enabled || !root) return;
    if (root.nodeType === 3) {
      processTextNode(root);
      return;
    }
    if (root.nodeType === 1) {
      processElementAttrs(root);
      if (root.shadowRoot) {
        observeRoot(root.shadowRoot);
        walkSubtree(root.shadowRoot);
      }
      if (shouldSkipElement(root)) return;
    }
    var walker;
    try {
      walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    } catch (_) {
      return;
    }
    var curr;
    while ((curr = walker.nextNode())) {
      if (curr.nodeType === 3) {
        processTextNode(curr);
      } else if (curr.nodeType === 1) {
        processElementAttrs(curr);
        if (curr.shadowRoot) {
          observeRoot(curr.shadowRoot);
          walkSubtree(curr.shadowRoot);
        }
      }
    }
  }

  function flush() {
    scheduled = false;
    if (!enabled) {
      pendingNodes.clear();
      return;
    }
    pendingNodes.forEach(function (node) {
      walkSubtree(node);
    });
    pendingNodes.clear();
  }

  function enqueue(node) {
    if (!node) return;
    pendingNodes.add(node);
    if (!scheduled) {
      scheduled = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(flush);
      } else {
        setTimeout(flush, 16);
      }
    }
  }

  function scanDocument() {
    if (!enabled) return;
    var root = document.body || document.documentElement;
    if (document.documentElement) observeRoot(document.documentElement);
    if (root) walkSubtree(root);
  }

  function boot() {
    scanDocument();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scanDocument, { once: true });
    }
    window.addEventListener('load', scanDocument, { once: true });
    // Safety passes for async SPA hydration
    setTimeout(scanDocument, 400);
    setTimeout(scanDocument, 1500);
    setTimeout(scanDocument, 3500);
  }

  window.__ANTIGRAVITY_CN__ = {
    version: '${version}',
    targetType: '${targetType}',
    dictionarySize: exactKeys.length,
    getTranslatedCount: function () {
      return translatedCount;
    },
    isEnabled: function () {
      return enabled;
    },
    enable: function () {
      enabled = true;
      scanDocument();
    },
    disable: function () {
      enabled = false;
      if (!document.body) return;
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
      var curr;
      while ((curr = walker.nextNode())) {
        if (curr.nodeType === 3 && originalTextMap.has(curr)) {
          curr.nodeValue = originalTextMap.get(curr);
        } else if (curr.nodeType === 1 && originalAttrMap.has(curr)) {
          var saved = originalAttrMap.get(curr);
          for (var a in saved) {
            if (Object.prototype.hasOwnProperty.call(saved, a)) {
              curr.setAttribute(a, saved[a]);
            }
          }
        }
      }
    },
  };

  boot();
})();
`;
}
