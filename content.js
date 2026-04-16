(() => {
  'use strict';

  /* ═══ DETECTION ════════════════════════════════════ */

  function detect() {
    const pre = document.querySelector('body > pre:first-child');
    const isJsonPage = pre || (document.contentType && document.contentType.includes('json'));
    if (!isJsonPage && !location.pathname.endsWith('.json')) return null;

    const raw = (pre || document.body).textContent.trim();
    if (!raw || raw[0] !== '{') return null;

    try {
      const spec = JSON.parse(raw);
      return (spec.swagger || spec.openapi) && spec.paths ? spec : null;
    } catch { return null; }
  }

  /* ═══ SPEC HELPERS ═════════════════════════════════ */

  function getBaseUrl(spec) {
    if (spec.openapi && spec.servers && spec.servers.length) {
      const raw = spec.servers[0].url;
      try { return new URL(raw).href.replace(/\/$/, ''); } catch {}
      return new URL(raw, location.origin).href.replace(/\/$/, '');
    }
    const scheme = spec.schemes && spec.schemes.includes('https')
      ? 'https'
      : (spec.schemes && spec.schemes[0] || location.protocol.replace(':', ''));
    const host = spec.host || location.host;
    const base = (spec.basePath || '').replace(/\/$/, '');
    return `${scheme}://${host}${base}`;
  }

  function getDefs(spec) {
    return spec.definitions || (spec.components && spec.components.schemas) || {};
  }

  function getEndpoints(spec) {
    const eps = [];
    const methods = ['get','post','put','delete','patch','options','head'];
    for (const [path, pathItem] of Object.entries(spec.paths || {})) {
      for (const [method, op] of Object.entries(pathItem)) {
        if (!methods.includes(method)) continue;
        eps.push(Object.assign({}, op, {
          method: method.toUpperCase(),
          path: path,
          _id: method + ':' + path,
        }));
      }
    }
    return eps;
  }

  function groupByTags(endpoints) {
    const groups = {};
    for (const ep of endpoints) {
      const tag = (ep.tags && ep.tags[0]) || 'default';
      if (!groups[tag]) groups[tag] = [];
      groups[tag].push(ep);
    }
    return groups;
  }

  function getBodySchema(op, spec) {
    if (spec.swagger) {
      const p = (op.parameters || []).find(function(p) { return p.in === 'body'; });
      return p ? p.schema : null;
    }
    if (op.requestBody && op.requestBody.content) {
      const json = op.requestBody.content['application/json'];
      return json ? json.schema : null;
    }
    return null;
  }

  function getNonBodyParams(op, spec) {
    if (spec.swagger) return (op.parameters || []).filter(function(p) { return p.in !== 'body'; });
    return op.parameters || [];
  }

  function getResponseSchema(resp) {
    if (resp.schema) return resp.schema;
    if (resp.content) {
      const json = resp.content['application/json'];
      return json ? json.schema : null;
    }
    return null;
  }

  function getSchemaName(schema) {
    if (!schema) return null;
    if (schema.$ref) return schema.$ref.split('/').pop();
    if (schema.allOf) {
      for (var i = 0; i < schema.allOf.length; i++) {
        var n = getSchemaName(schema.allOf[i]);
        if (n) return n;
      }
    }
    if (schema.items) {
      var name = getSchemaName(schema.items);
      return name ? name + '[]' : null;
    }
    return null;
  }

  /* ═══ SCHEMA RESOLUTION ════════════════════════════ */

  function resolveRef(ref, spec) {
    var parts = ref.replace('#/', '').split('/');
    var node = spec;
    for (var i = 0; i < parts.length; i++) {
      node = node && node[parts[i]];
    }
    return node || null;
  }

  function resolveSchema(schema, spec, visited) {
    if (!visited) visited = {};
    if (!schema) return null;

    if (schema.$ref) {
      if (visited[schema.$ref]) return { type: 'object', _circular: schema.$ref };
      visited[schema.$ref] = true;
      return resolveSchema(resolveRef(schema.$ref, spec), spec, visited);
    }

    if (schema.allOf) {
      var merged = { type: 'object', properties: {}, required: [] };
      for (var i = 0; i < schema.allOf.length; i++) {
        var v2 = {};
        for (var k in visited) v2[k] = true;
        var r = resolveSchema(schema.allOf[i], spec, v2);
        if (r && r.properties) Object.assign(merged.properties, r.properties);
        if (r && r.required) merged.required = merged.required.concat(r.required);
      }
      return merged;
    }

    if (schema.oneOf && schema.oneOf.length) {
      return resolveSchema(schema.oneOf[0], spec, visited);
    }

    if (schema.anyOf && schema.anyOf.length) {
      return resolveSchema(schema.anyOf[0], spec, visited);
    }

    return schema;
  }

  function genExample(schema, spec, visited) {
    if (!visited) visited = {};
    var r = resolveSchema(schema, spec, Object.assign({}, visited));
    if (!r) return null;
    if (r._circular) return '(circular)';
    if (r.example !== undefined) return r.example;
    if (r.enum) return r.enum[0];

    switch (r.type) {
      case 'object': {
        var obj = {};
        if (r.properties) {
          for (var key in r.properties) {
            obj[key] = genExample(r.properties[key], spec, Object.assign({}, visited));
          }
        }
        return obj;
      }
      case 'array':
        return r.items ? [genExample(r.items, spec, Object.assign({}, visited))] : [];
      case 'string':
        return r.format === 'date-time' ? '2024-01-01T00:00:00Z' :
               r.format === 'email' ? 'user@example.com' :
               r.format === 'uri' ? 'https://example.com' : 'string';
      case 'integer': return 0;
      case 'number':  return 0;
      case 'boolean': return true;
      default: return null;
    }
  }

  /* ═══ SYNTAX HIGHLIGHTING ══════════════════════════ */

  function highlight(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?/g, function(match) {
        if (/:$/.test(match)) {
          return '<span class="hl-key">' + match.slice(0, -1) + '</span>:';
        }
        return '<span class="hl-str">' + match + '</span>';
      })
      .replace(/\b(true|false)\b/g, '<span class="hl-bool">$1</span>')
      .replace(/\bnull\b/g, '<span class="hl-null">null</span>')
      .replace(/\b(-?\d+\.?\d*([eE][+-]?\d+)?)\b/g, '<span class="hl-num">$1</span>');
  }

  /* ═══ ELEMENT HELPER ═══════════════════════════════ */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  /* ═══ JWT HELPERS ═══════════════════════════════════ */

  function decodeJwtPayload(token) {
    try {
      var raw = token.replace(/^Bearer\s+/i, '');
      var parts = raw.split('.');
      if (parts.length !== 3) return null;
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      return JSON.parse(atob(b64));
    } catch (e) {
      return null;
    }
  }

  function extractJwtClaims(payload) {
    if (!payload) return null;

    // Collect values from nested objects (e.g. Auth0 namespaced claims)
    var nested = {};
    for (var key in payload) {
      var v = payload[key];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (var nk in v) nested[nk] = v[nk];
      }
    }

    // Find the first *_user_id key in nested claims
    var primaryId = null, primaryIdKey = null;
    for (var nk in nested) {
      if (/_user_id$/.test(nk)) {
        primaryIdKey = nk;
        primaryId = nested[nk];
        break;
      }
    }

    return {
      email: payload.email || payload.preferred_username || nested.email || null,
      name: payload.name || payload.given_name || nested.name || null,
      primaryId: primaryId,
      primaryIdKey: primaryIdKey,
      userId: payload.sub || payload.user_id || payload.uid || null,
      exp: typeof payload.exp === 'number' ? payload.exp : null,
      iat: typeof payload.iat === 'number' ? payload.iat : null,
    };
  }

  function getInitials(claims) {
    if (!claims) return null;
    if (claims.name) {
      var parts = claims.name.trim().split(/\s+/);
      if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      return parts[0].substring(0, 2).toUpperCase();
    }
    if (claims.email) {
      var local = claims.email.split('@')[0];
      var segments = local.split(/[._-]/);
      if (segments.length >= 2) return (segments[0][0] + segments[1][0]).toUpperCase();
      return local.substring(0, 2).toUpperCase();
    }
    if (claims.primaryId) return claims.primaryId.substring(0, 2).toUpperCase();
    if (claims.userId) return claims.userId.substring(0, 2).toUpperCase();
    return null;
  }

  function shortenKey(key) {
    // Strip URL namespace prefixes: "https://example.com/app_metadata" → "app_metadata"
    var m = key.match(/^https?:\/\/[^/]+\/(.+)$/);
    return m ? m[1] : key;
  }

  function formatExpiry(expUnix) {
    if (!expUnix) return null;
    var now = Math.floor(Date.now() / 1000);
    var diff = expUnix - now;
    if (diff <= 0) {
      var ago = Math.abs(diff);
      if (ago < 60) return 'expired just now';
      if (ago < 3600) return 'expired ' + Math.floor(ago / 60) + 'm ago';
      if (ago < 86400) return 'expired ' + Math.floor(ago / 3600) + 'h ago';
      return 'expired ' + Math.floor(ago / 86400) + 'd ago';
    }
    if (diff < 60) return 'expires in <1m';
    if (diff < 3600) return 'expires in ' + Math.floor(diff / 60) + 'm';
    if (diff < 86400) return 'expires in ' + Math.floor(diff / 3600) + 'h';
    return 'expires in ' + Math.floor(diff / 86400) + 'd';
  }

  var AVATAR_COLORS = [
    'var(--ctp-blue)', 'var(--ctp-mauve)', 'var(--ctp-green)',
    'var(--ctp-peach)', 'var(--ctp-pink)', 'var(--ctp-teal)',
    'var(--ctp-sapphire)', 'var(--ctp-lavender)',
  ];

  function avatarColorFromString(str) {
    if (!str) return AVATAR_COLORS[0];
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  /* ═══ TOKEN MANAGEMENT ═════════════════════════════ */

  var tokenInput, tokenPanel;

  var auth = {
    host: location.host,
    token: '',
    saved: [],

    load: function() {
      var self = this;
      chrome.storage.local.get('tokens', function(data) {
        var hostData = data.tokens && data.tokens[self.host];
        if (hostData) {
          self.token = hostData.current || '';
          self.saved = hostData.saved || [];
          if (self.token && tokenInput) {
            tokenInput.value = self.token;
            updateAuthState(true);
          }
        }
        renderTokenPanel();
      });
    },

    persist: function() {
      var self = this;
      chrome.storage.local.get('tokens', function(data) {
        var tokens = data.tokens || {};
        tokens[self.host] = { current: self.token, saved: self.saved };
        chrome.storage.local.set({ tokens: tokens });
      });
    },

    setToken: function(t) {
      this.token = t;
      this.persist();
    },

    saveToken: function(name) {
      this.saved.push({ name: name, token: this.token, savedAt: new Date().toISOString() });
      this.persist();
    },

    deleteToken: function(idx) {
      this.saved.splice(idx, 1);
      this.persist();
    },
  };

  function updateAuthState(active) {
    var btn = document.querySelector('.se-auth-btn');
    var header = document.querySelector('.se-header');
    if (!btn || !header) return;
    if (active) {
      btn.textContent = 'Clear';
      btn.classList.add('active');
      header.classList.add('authorized');
    } else {
      btn.textContent = 'Authorize';
      btn.classList.remove('active');
      header.classList.remove('authorized');
    }
    refreshAvatar();
  }

  function refreshAvatar() {
    var toggle = document.querySelector('.se-avatar-toggle');
    if (!toggle) return;
    toggle.innerHTML = '';

    var payload = decodeJwtPayload(auth.token);
    var claims = extractJwtClaims(payload);
    var initials = getInitials(claims);

    if (auth.token && initials) {
      var circle = el('div', 'se-avatar-circle');
      circle.textContent = initials;
      circle.style.backgroundColor = avatarColorFromString(claims.email || claims.primaryId || claims.userId);
      toggle.appendChild(circle);
    } else if (auth.token) {
      var circle = el('div', 'se-avatar-circle se-avatar-key');
      circle.textContent = '\uD83D\uDD11';
      toggle.appendChild(circle);
    } else {
      var arrow = el('span', 'se-avatar-arrow', '\u25BE');
      toggle.appendChild(arrow);
    }
  }

  function renderTokenPanel() {
    if (!tokenPanel) return;
    tokenPanel.innerHTML = '';

    // ── Active Token Section ──
    var activeSection = el('div', 'se-panel-active');

    if (auth.token) {
      var payload = decodeJwtPayload(auth.token);
      var claims = extractJwtClaims(payload);

      if (claims) {
        // ── Hero card: avatar + identity ──
        var card = el('div', 'se-active-card');

        var cardLeft = el('div', 'se-active-avatar');
        var initials = getInitials(claims);
        if (initials) {
          var bigAvatar = el('div', 'se-avatar-circle se-avatar-lg');
          bigAvatar.textContent = initials;
          bigAvatar.style.backgroundColor = avatarColorFromString(claims.email || claims.primaryId || claims.userId);
          cardLeft.appendChild(bigAvatar);
        }
        card.appendChild(cardLeft);

        var cardRight = el('div', 'se-active-info');
        if (claims.name) cardRight.appendChild(el('div', 'se-active-name', claims.name));
        if (claims.email) cardRight.appendChild(el('div', 'se-active-email', claims.email));

        // *_user_id — primary identifier with prominent copy
        if (claims.primaryId) {
          var idRow = el('div', 'se-active-id-row');
          idRow.appendChild(el('span', 'se-active-id-label', claims.primaryIdKey));
          idRow.appendChild(el('span', 'se-active-id-val', claims.primaryId));
          var idCopy = el('button', 'se-active-id-copy', 'Copy');
          idCopy.addEventListener('click', function(e) {
            e.stopPropagation();
            navigator.clipboard.writeText(claims.primaryId);
            idCopy.textContent = 'Copied!';
            setTimeout(function() { idCopy.textContent = 'Copy'; }, 1200);
          });
          idRow.appendChild(idCopy);
          cardRight.appendChild(idRow);
        }

        var expiry = formatExpiry(claims.exp);
        if (expiry) {
          var expiryEl = el('div', 'se-active-expiry', expiry);
          if (claims.exp && claims.exp <= Math.floor(Date.now() / 1000)) {
            expiryEl.classList.add('expired');
          }
          cardRight.appendChild(expiryEl);
        }

        card.appendChild(cardRight);
        activeSection.appendChild(card);

        // ── Full metadata: stacked layout, objects flattened ──
        var metaTable = el('div', 'se-meta-table');
        var TIMESTAMP_KEYS = { exp: 1, iat: 1, nbf: 1, auth_time: 1 };

        function addMetaRow(parentEl, key, displayKey, val, depth) {
          var row = el('div', 'se-meta-row' + (depth ? ' se-meta-nested' : ''));

          var keyEl = el('span', 'se-meta-key', displayKey);
          if (displayKey !== key) keyEl.title = key;
          row.appendChild(keyEl);

          var displayVal, copyVal;
          if (TIMESTAMP_KEYS[key] && typeof val === 'number') {
            var d = new Date(val * 1000);
            displayVal = d.toLocaleString() + ' (' + formatExpiry(val) + ')';
            copyVal = String(val);
          } else if (Array.isArray(val)) {
            displayVal = JSON.stringify(val, null, 2);
            copyVal = JSON.stringify(val);
          } else {
            displayVal = String(val);
            copyVal = String(val);
          }

          var valRow = el('div', 'se-meta-val-row');
          var valEl = el('span', 'se-meta-val', displayVal);
          if (Array.isArray(val)) valEl.classList.add('se-meta-val-block');
          valRow.appendChild(valEl);

          var cpBtn = el('button', 'se-meta-copy', 'Copy');
          cpBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            navigator.clipboard.writeText(copyVal);
            cpBtn.textContent = 'Copied!';
            setTimeout(function() { cpBtn.textContent = 'Copy'; }, 1200);
          });
          valRow.appendChild(cpBtn);

          row.appendChild(valRow);
          parentEl.appendChild(row);
        }

        var keys = Object.keys(payload).sort();
        for (var k = 0; k < keys.length; k++) {
          (function(key) {
            var val = payload[key];
            var shortKey = shortenKey(key);

            if (val && typeof val === 'object' && !Array.isArray(val)) {
              // Object: render as group header + flattened child rows
              var group = el('div', 'se-meta-group');
              group.appendChild(el('div', 'se-meta-group-title', shortKey));
              if (shortKey !== key) group.firstChild.title = key;

              var nkeys = Object.keys(val).sort();
              for (var n = 0; n < nkeys.length; n++) {
                (function(nk) {
                  addMetaRow(group, nk, nk, val[nk], 1);
                })(nkeys[n]);
              }
              metaTable.appendChild(group);
            } else {
              addMetaRow(metaTable, key, shortKey, val, 0);
            }
          })(keys[k]);
        }

        activeSection.appendChild(metaTable);
      } else {
        // Non-JWT active token
        var card = el('div', 'se-active-card se-active-opaque');
        var keyIcon = el('div', 'se-active-avatar');
        keyIcon.appendChild(el('div', 'se-avatar-circle se-avatar-lg se-avatar-key', '\uD83D\uDD11'));
        card.appendChild(keyIcon);

        var info = el('div', 'se-active-info');
        info.appendChild(el('div', 'se-active-name', 'API Key'));
        info.appendChild(el('div', 'se-active-preview', auth.token.substring(0, 32) + '...'));
        card.appendChild(info);
        activeSection.appendChild(card);
      }
    } else {
      activeSection.appendChild(el('div', 'se-panel-empty', 'No token active'));
    }

    tokenPanel.appendChild(activeSection);

    // ── Divider ──
    tokenPanel.appendChild(el('div', 'se-panel-divider'));

    // ── Saved Tokens Section ──
    var savedSection = el('div', 'se-panel-saved');
    savedSection.appendChild(el('div', 'se-panel-section-title', 'Saved Tokens'));

    if (!auth.saved.length) {
      savedSection.appendChild(el('div', 'se-no-tokens', 'No saved tokens'));
    } else {
      var list = el('div', 'se-panel-token-list');

      for (var i = 0; i < auth.saved.length; i++) {
        (function(idx) {
          var t = auth.saved[idx];
          var isActive = t.token === auth.token;
          var item = el('div', 'se-panel-token-item' + (isActive ? ' active' : ''));

          var tPayload = decodeJwtPayload(t.token);
          var tClaims = extractJwtClaims(tPayload);
          var tInitials = getInitials(tClaims);

          // Mini avatar
          var miniAvatar = el('div', 'se-avatar-circle se-avatar-sm');
          if (tInitials) {
            miniAvatar.textContent = tInitials;
            miniAvatar.style.backgroundColor = avatarColorFromString(
              (tClaims && tClaims.email) || (tClaims && tClaims.primaryId) || (tClaims && tClaims.userId)
            );
          } else {
            miniAvatar.textContent = '\uD83D\uDD11';
            miniAvatar.classList.add('se-avatar-key');
          }
          item.appendChild(miniAvatar);

          // Token info column
          var info = el('div', 'se-panel-token-info');
          info.appendChild(el('div', 'se-panel-token-name', t.name));
          if (tClaims && tClaims.email) {
            info.appendChild(el('div', 'se-panel-token-email', tClaims.email));
          } else if (tClaims && tClaims.primaryId) {
            info.appendChild(el('div', 'se-panel-token-email', tClaims.primaryId));
          } else {
            info.appendChild(el('div', 'se-panel-token-preview', t.token.substring(0, 24) + '...'));
          }
          item.appendChild(info);

          // Actions
          var actions = el('div', 'se-panel-token-actions');

          if (isActive) {
            actions.appendChild(el('span', 'se-panel-token-active-badge', 'Active'));
          } else {
            var switchBtn = el('button', 'se-token-use', 'Switch');
            switchBtn.addEventListener('click', function(e) {
              e.stopPropagation();
              tokenInput.value = t.token;
              auth.setToken(t.token);
              updateAuthState(true);
              renderTokenPanel();
            });
            actions.appendChild(switchBtn);
          }

          var delBtn = el('button', 'se-token-del', '\u2715');
          delBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            auth.deleteToken(idx);
            renderTokenPanel();
          });
          actions.appendChild(delBtn);

          item.appendChild(actions);
          list.appendChild(item);
        })(i);
      }
      savedSection.appendChild(list);
    }

    tokenPanel.appendChild(savedSection);
  }

  /* ═══ UI: PAGE SHELL ═══════════════════════════════ */

  function buildPage(spec) {
    var baseUrl = getBaseUrl(spec);
    var endpoints = getEndpoints(spec);
    var groups = groupByTags(endpoints);

    document.title = (spec.info && spec.info.title || 'API') + ' \u2014 Explorer';

    // Clear and rebuild head
    document.head.innerHTML = '';

    var meta = document.createElement('meta');
    meta.setAttribute('charset', 'UTF-8');
    document.head.appendChild(meta);

    var vp = document.createElement('meta');
    vp.name = 'viewport';
    vp.content = 'width=device-width, initial-scale=1';
    document.head.appendChild(vp);

    var title = document.createElement('title');
    title.textContent = document.title;
    document.head.appendChild(title);

    // Google Fonts
    var fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap';
    document.head.appendChild(fonts);

    // Extension CSS
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = chrome.runtime.getURL('styles.css');
    document.head.appendChild(css);

    // Clear body
    document.body.innerHTML = '';
    document.body.className = 'se-body';

    // Header
    document.body.appendChild(buildHeader(spec, baseUrl));

    // Layout
    var layout = el('div', 'se-layout');
    var sidebar = buildSidebar(groups, spec, baseUrl);
    layout.appendChild(sidebar);

    // Resize handle
    var handle = el('div', 'se-resize-handle');
    layout.appendChild(handle);
    initSidebarResize(handle, sidebar);

    var main = el('main', 'se-main');
    main.appendChild(buildWelcome(spec, baseUrl, endpoints));
    layout.appendChild(main);

    document.body.appendChild(layout);

    // Load saved tokens
    auth.load();
  }

  /* ═══ SIDEBAR RESIZE ══════════════════════════════ */

  function initSidebarResize(handle, sidebar) {
    var startX, startW;

    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      startX = e.clientX;
      startW = sidebar.offsetWidth;
      handle.classList.add('dragging');
      document.body.classList.add('resizing');
      document.addEventListener('mousemove', onDrag);
      document.addEventListener('mouseup', onStop);
    });

    function onDrag(e) {
      var newW = startW + (e.clientX - startX);
      if (newW >= 180 && newW <= window.innerWidth * 0.5) {
        sidebar.style.width = newW + 'px';
      }
    }

    function onStop() {
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing');
      document.removeEventListener('mousemove', onDrag);
      document.removeEventListener('mouseup', onStop);
    }
  }

  /* ═══ UI: HEADER ═══════════════════════════════════ */

  function buildHeader(spec, baseUrl) {
    var header = el('header', 'se-header');

    // Left
    var left = el('div', 'se-header-left');
    left.appendChild(el('span', 'se-logo', '\u26A1'));
    left.appendChild(el('span', 'se-title', (spec.info && spec.info.title) || 'API Explorer'));
    if (spec.info && spec.info.version) {
      left.appendChild(el('span', 'se-version', spec.info.version));
    }
    header.appendChild(left);

    // Right — auth controls
    var right = el('div', 'se-header-right');

    tokenInput = el('input', 'se-token-input');
    tokenInput.type = 'text';
    tokenInput.placeholder = 'Bearer token\u2026';
    tokenInput.spellcheck = false;
    tokenInput.autocomplete = 'off';

    var authBtn = el('button', 'se-auth-btn', 'Authorize');

    authBtn.addEventListener('click', function() {
      if (auth.token) {
        auth.setToken('');
        tokenInput.value = '';
        updateAuthState(false);
      } else {
        var t = tokenInput.value.trim();
        if (t) {
          auth.setToken(t);
          updateAuthState(true);
        }
      }
    });

    tokenInput.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') authBtn.click();
    });

    var saveBtn = el('button', 'se-save-btn', '\uD83D\uDCBE');
    saveBtn.title = 'Save current token';
    saveBtn.addEventListener('click', function() {
      if (!auth.token) return;
      auth.saveToken('Token ' + (auth.saved.length + 1));
      renderTokenPanel();
    });

    var avatarToggle = el('div', 'se-avatar-toggle');
    avatarToggle.title = 'Account & saved tokens';
    avatarToggle.addEventListener('click', function(e) {
      e.stopPropagation();
      renderTokenPanel();
      tokenPanel.classList.toggle('open');
    });

    tokenPanel = el('div', 'se-token-panel');

    right.appendChild(tokenInput);
    right.appendChild(authBtn);
    right.appendChild(saveBtn);
    right.appendChild(avatarToggle);
    right.appendChild(tokenPanel);
    header.appendChild(right);

    // Close panel on outside click
    document.addEventListener('click', function() {
      tokenPanel.classList.remove('open');
    });

    return header;
  }

  /* ═══ UI: SIDEBAR ══════════════════════════════════ */

  function buildSidebar(groups, spec, baseUrl) {
    var sidebar = el('aside', 'se-sidebar');

    // Search
    var searchWrap = el('div', 'se-search');
    var searchInput = el('input', 'se-search-input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Filter endpoints\u2026';
    searchInput.addEventListener('input', function() { filterEndpoints(searchInput.value); });
    searchWrap.appendChild(searchInput);
    sidebar.appendChild(searchWrap);

    // Count
    var total = 0;
    for (var tag in groups) total += groups[tag].length;
    sidebar.appendChild(el('div', 'se-endpoint-count', total + ' endpoints'));

    // Groups
    var nav = el('nav', 'se-nav');
    for (var tagName in groups) {
      var eps = groups[tagName];
      var group = el('div', 'se-tag-group');
      group.dataset.tag = tagName;

      var hdr = el('div', 'se-tag-header');
      hdr.innerHTML = '<span class="se-tag-arrow">\u25B8</span> ' +
        escHtml(tagName) +
        ' <span class="se-tag-count">' + eps.length + '</span>';
      hdr.addEventListener('click', function() {
        this.parentNode.classList.toggle('collapsed');
      });
      group.appendChild(hdr);

      var list = el('div', 'se-tag-endpoints');
      for (var j = 0; j < eps.length; j++) {
        (function(ep) {
          var link = el('a', 'se-endpoint-link');
          link.dataset.id = ep._id;
          var mcls = 'se-method se-method-' + ep.method.toLowerCase();
          link.innerHTML = '<span class="' + mcls + '">' + ep.method + '</span>' +
            '<span class="se-path">' + escHtml(ep.path) + '</span>';
          link.addEventListener('click', function() { selectEndpoint(ep, spec, baseUrl); });
          list.appendChild(link);
        })(eps[j]);
      }
      group.appendChild(list);
      nav.appendChild(group);
    }
    sidebar.appendChild(nav);

    return sidebar;
  }

  function filterEndpoints(query) {
    var q = query.toLowerCase();
    var links = document.querySelectorAll('.se-endpoint-link');
    for (var i = 0; i < links.length; i++) {
      links[i].style.display = links[i].textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
    }
    var groups = document.querySelectorAll('.se-tag-group');
    for (var j = 0; j < groups.length; j++) {
      var visible = groups[j].querySelectorAll('.se-endpoint-link:not([style*="display: none"])');
      groups[j].style.display = visible.length ? '' : 'none';
    }
  }

  /* ═══ UI: WELCOME SCREEN ═══════════════════════════ */

  function buildWelcome(spec, baseUrl, endpoints) {
    var w = el('div', 'se-welcome');

    w.appendChild(el('h1', 'se-welcome-title', (spec.info && spec.info.title) || 'API Explorer'));

    if (spec.info && spec.info.version) {
      w.appendChild(el('span', 'se-welcome-version', spec.info.version));
    }

    if (spec.info && spec.info.description) {
      w.appendChild(el('p', 'se-welcome-desc', spec.info.description));
    }

    var grid = el('div', 'se-info-grid');

    var urlItem = el('div', 'se-info-item');
    urlItem.appendChild(el('span', 'se-info-label', 'Base URL'));
    urlItem.appendChild(el('code', 'se-info-value', baseUrl));
    grid.appendChild(urlItem);

    var countItem = el('div', 'se-info-item');
    countItem.appendChild(el('span', 'se-info-label', 'Endpoints'));
    countItem.appendChild(el('span', 'se-info-value', String(endpoints.length)));
    grid.appendChild(countItem);

    var secDefs = spec.securityDefinitions || (spec.components && spec.components.securitySchemes) || {};
    var authTypes = Object.keys(secDefs);
    var authItem = el('div', 'se-info-item');
    authItem.appendChild(el('span', 'se-info-label', 'Authentication'));
    authItem.appendChild(el('span', 'se-info-value', authTypes.length ? authTypes.join(', ') : 'None'));
    grid.appendChild(authItem);

    w.appendChild(grid);
    w.appendChild(el('p', 'se-welcome-hint', 'Select an endpoint from the sidebar to start testing'));

    return w;
  }

  /* ═══ UI: ENDPOINT SELECTION ═══════════════════════ */

  function selectEndpoint(ep, spec, baseUrl) {
    // Highlight in sidebar
    var links = document.querySelectorAll('.se-endpoint-link');
    for (var i = 0; i < links.length; i++) links[i].classList.remove('selected');
    var sel = document.querySelector('[data-id="' + ep._id + '"]');
    if (sel) sel.classList.add('selected');

    // Render detail
    var main = document.querySelector('.se-main');
    main.innerHTML = '';
    main.appendChild(buildEndpointDetail(ep, spec, baseUrl));
    main.scrollTop = 0;
  }

  /* ═══ UI: ENDPOINT DETAIL ══════════════════════════ */

  function buildEndpointDetail(ep, spec, baseUrl) {
    var detail = el('div', 'se-endpoint-detail');

    // Method + path header
    var header = el('div', 'se-ep-header');
    header.appendChild(el('span', 'se-method-badge se-method-' + ep.method.toLowerCase(), ep.method));
    header.appendChild(el('span', 'se-ep-path', ep.path));
    detail.appendChild(header);

    // URL preview
    detail.appendChild(el('div', 'se-url-preview', baseUrl + ep.path));

    // Summary & description
    if (ep.summary) detail.appendChild(el('h3', 'se-ep-summary', ep.summary));
    if (ep.description && ep.description !== ep.summary) {
      detail.appendChild(el('p', 'se-ep-desc', ep.description));
    }

    // Security indicator
    if (ep.security && ep.security.length) {
      detail.appendChild(el('div', 'se-security-badge', '\uD83D\uDD12 Requires authentication'));
    }

    // Parameters
    var params = getNonBodyParams(ep, spec);
    if (params.length) {
      var paramSection = el('section', 'se-section');
      paramSection.appendChild(el('h4', 'se-section-title', 'Parameters'));
      var paramContainer = el('div', 'se-params');
      for (var i = 0; i < params.length; i++) {
        paramContainer.appendChild(buildParamRow(params[i], spec));
      }
      paramSection.appendChild(paramContainer);
      detail.appendChild(paramSection);
    }

    // Request body
    var bodySchema = getBodySchema(ep, spec);
    if (bodySchema) {
      var bodySection = el('section', 'se-section');
      bodySection.appendChild(el('h4', 'se-section-title', 'Request Body'));
      var editor = el('textarea', 'se-json-editor');
      editor.spellcheck = false;
      var example = genExample(bodySchema, spec);
      editor.value = example ? JSON.stringify(example, null, 2) : '{}';

      // Tab key inserts spaces
      editor.addEventListener('keydown', function(e) {
        if (e.key === 'Tab') {
          e.preventDefault();
          var start = this.selectionStart;
          var end = this.selectionEnd;
          this.value = this.value.substring(0, start) + '  ' + this.value.substring(end);
          this.selectionStart = this.selectionEnd = start + 2;
        }
      });

      bodySection.appendChild(editor);
      detail.appendChild(bodySection);
    }

    // Send button
    var sendRow = el('div', 'se-send-row');
    var sendBtn = el('button', 'se-send-btn', '\u25B6 Send Request');
    sendBtn.addEventListener('click', function() { execRequest(ep, spec, baseUrl, detail); });
    sendRow.appendChild(sendBtn);
    detail.appendChild(sendRow);

    // Keyboard shortcut: Ctrl/Cmd+Enter to send
    detail.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        sendBtn.click();
      }
    });
    detail.setAttribute('tabindex', '-1');

    // Response area (filled after send)
    detail.appendChild(el('div', 'se-response', null));
    detail.lastChild.id = 'se-response';

    // Expected responses
    if (ep.responses) {
      var expSection = el('section', 'se-section se-expected');
      expSection.appendChild(el('h4', 'se-section-title', 'Responses'));

      var codes = el('div', 'se-response-codes');
      for (var code in ep.responses) {
        var resp = ep.responses[code];
        var codeItem = el('div', 'se-code-item');
        var badgeCls = 'se-code-badge se-code-' + code.charAt(0) + 'xx';
        codeItem.appendChild(el('span', badgeCls, code));
        codeItem.appendChild(el('span', 'se-code-desc', resp.description || ''));

        var rSchema = getResponseSchema(resp);
        var schemaName = getSchemaName(rSchema);
        if (schemaName) {
          codeItem.appendChild(el('span', 'se-code-schema', schemaName));
        }

        // Expandable schema view
        if (rSchema) {
          (function(schema, item) {
            var toggleBtn = el('button', 'se-schema-toggle', 'schema');
            var schemaDiv = el('div', 'se-schema');
            buildSchemaView(schemaDiv, schema, spec);

            toggleBtn.addEventListener('click', function() {
              schemaDiv.classList.toggle('open');
              this.textContent = schemaDiv.classList.contains('open') ? 'hide' : 'schema';
            });

            item.appendChild(toggleBtn);
            item.appendChild(schemaDiv);
          })(rSchema, codeItem);
        }

        codes.appendChild(codeItem);
      }
      expSection.appendChild(codes);
      detail.appendChild(expSection);
    }

    return detail;
  }

  /* ═══ UI: PARAMETER ROW ════════════════════════════ */

  function buildParamRow(param, spec) {
    var row = el('div', 'se-param-row');

    var nameEl = el('label', 'se-param-name', param.name);
    if (param.required) nameEl.classList.add('required');

    var locBadge = el('span', 'se-param-loc', param.in);

    var input;
    var enumVals = param.enum || (param.schema && param.schema.enum);

    if (enumVals) {
      input = el('select', 'se-param-input');
      var emptyOpt = el('option', '', '');
      emptyOpt.value = '';
      input.appendChild(emptyOpt);
      for (var i = 0; i < enumVals.length; i++) {
        var opt = el('option', '', enumVals[i]);
        opt.value = enumVals[i];
        input.appendChild(opt);
      }
    } else if (param.type === 'boolean' || (param.schema && param.schema.type === 'boolean')) {
      input = el('select', 'se-param-input');
      var vals = ['', 'true', 'false'];
      for (var j = 0; j < vals.length; j++) {
        var boolOpt = el('option', '', vals[j] || '\u2014');
        boolOpt.value = vals[j];
        input.appendChild(boolOpt);
      }
    } else {
      input = el('input', 'se-param-input');
      input.type = 'text';
      input.placeholder = param.description || (param.type || (param.schema && param.schema.type) || 'string');
    }

    input.dataset.name = param.name;
    input.dataset.in = param.in;

    row.appendChild(nameEl);
    row.appendChild(locBadge);
    row.appendChild(input);

    if (param.description) {
      row.appendChild(el('span', 'se-param-desc', param.description));
    }

    return row;
  }

  /* ═══ UI: SCHEMA VIEW ══════════════════════════════ */

  function buildSchemaView(container, schema, spec, depth) {
    if (!depth) depth = 0;
    var maxDepth = 6;
    var resolved = resolveSchema(schema, spec);
    if (!resolved || !resolved.properties) {
      container.textContent = resolved ? (resolved.type || 'unknown') : 'unknown';
      return;
    }

    for (var name in resolved.properties) {
      var prop = resolved.properties[name];
      var resolvedProp = resolveSchema(prop, spec);
      var type = resolvedProp
        ? (resolvedProp.type || (resolvedProp._circular ? 'circular' : 'object'))
        : 'unknown';
      var isRequired = resolved.required && resolved.required.indexOf(name) >= 0;

      // For arrays, show array<itemType>
      var itemSchema = null;
      if (type === 'array' && resolvedProp && resolvedProp.items) {
        var resolvedItems = resolveSchema(resolvedProp.items, spec);
        var itemType = resolvedItems
          ? (resolvedItems.type || (resolvedItems._circular ? 'circular' : 'object'))
          : 'unknown';
        type = 'array<' + itemType + '>';
        if (resolvedItems && resolvedItems.properties && depth < maxDepth) {
          itemSchema = resolvedItems;
        }
      }

      var row = el('div', 'se-schema-row');
      row.style.paddingLeft = (depth * 16) + 'px';
      row.appendChild(el('span', 'se-schema-name', name));
      row.appendChild(el('span', 'se-schema-type', type));
      if (isRequired) row.appendChild(el('span', 'se-schema-required', 'required'));
      if (resolvedProp && resolvedProp.description) {
        row.appendChild(el('span', 'se-schema-desc', resolvedProp.description));
      }
      container.appendChild(row);

      // Recursively expand nested object properties
      if (depth < maxDepth && resolvedProp && resolvedProp.properties) {
        buildSchemaView(container, resolvedProp, spec, depth + 1);
      } else if (itemSchema) {
        buildSchemaView(container, itemSchema, spec, depth + 1);
      }
    }
  }

  /* ═══ REQUEST EXECUTION ════════════════════════════ */

  function execRequest(ep, spec, baseUrl, detail) {
    var responseArea = document.getElementById('se-response');
    if (!responseArea) return;
    responseArea.innerHTML = '';

    var sendBtn = detail.querySelector('.se-send-btn');
    sendBtn.textContent = '\u23F3 Sending\u2026';
    sendBtn.disabled = true;
    sendBtn.classList.add('se-loading');

    // Collect params
    var url = baseUrl + ep.path;
    var queryParts = [];
    var headers = {};

    if (auth.token) {
      var t = auth.token.trim();
      headers['Authorization'] = /^Bearer /i.test(t) ? t : 'Bearer ' + t;
    }

    var inputs = detail.querySelectorAll('.se-param-input');
    for (var i = 0; i < inputs.length; i++) {
      var val = inputs[i].value.trim();
      if (!val) continue;
      var loc = inputs[i].dataset.in;
      var name = inputs[i].dataset.name;

      if (loc === 'path') {
        url = url.replace('{' + name + '}', encodeURIComponent(val));
      } else if (loc === 'query') {
        queryParts.push(encodeURIComponent(name) + '=' + encodeURIComponent(val));
      } else if (loc === 'header') {
        headers[name] = val;
      }
    }

    if (queryParts.length) url += '?' + queryParts.join('&');

    // Body
    var bodyEditor = detail.querySelector('.se-json-editor');
    var body = null;
    if (bodyEditor && ['POST', 'PUT', 'PATCH'].includes(ep.method)) {
      body = bodyEditor.value;
      headers['Content-Type'] = 'application/json';
    }

    var opts = { method: ep.method, headers: headers };
    if (body) opts.body = body;

    var t0 = performance.now();

    fetch(url, opts).then(function(resp) {
      var elapsed = Math.round(performance.now() - t0);
      return resp.text().then(function(text) {
        return { status: resp.status, statusText: resp.statusText, ok: resp.ok, text: text, time: elapsed, headers: resp.headers };
      });
    }).then(function(result) {
      var pretty;
      try { pretty = JSON.stringify(JSON.parse(result.text), null, 2); }
      catch (e) { pretty = result.text; }

      renderResponse(responseArea, {
        status: result.status,
        statusText: result.statusText,
        time: result.time,
        body: pretty,
        ok: result.ok,
        headers: result.headers,
      });
    }).catch(function(err) {
      renderResponse(responseArea, {
        status: 0,
        statusText: 'Network Error',
        time: Math.round(performance.now() - t0),
        body: err.message,
        ok: false,
        headers: null,
      });
    }).finally(function() {
      sendBtn.textContent = '\u25B6 Send Request';
      sendBtn.disabled = false;
      sendBtn.classList.remove('se-loading');
    });
  }

  /* ═══ RESPONSE RENDERER ════════════════════════════ */

  function renderResponse(container, resp) {
    container.innerHTML = '';

    var header = el('div', 'se-response-header');

    var statusCls = resp.ok ? 'se-status-ok' : (resp.status >= 400 || resp.status === 0 ? 'se-status-err' : 'se-status-warn');
    var statusText = resp.status ? (resp.status + ' ' + resp.statusText) : resp.statusText;
    header.appendChild(el('span', 'se-status-badge ' + statusCls, statusText));

    if (resp.time) {
      header.appendChild(el('span', 'se-response-time', resp.time + 'ms'));
    }

    var copyBtn = el('button', 'se-copy-btn', 'Copy');
    copyBtn.addEventListener('click', function() {
      navigator.clipboard.writeText(resp.body);
      copyBtn.textContent = 'Copied!';
      setTimeout(function() { copyBtn.textContent = 'Copy'; }, 1500);
    });
    header.appendChild(copyBtn);
    container.appendChild(header);

    // Response headers (collapsible)
    if (resp.headers) {
      var hdrsToggle = el('button', 'se-resp-headers-toggle', '\u25B8 Response Headers');
      var hdrsDiv = el('div', 'se-resp-headers');
      try {
        resp.headers.forEach(function(value, name) {
          var line = el('div', 'se-resp-header-line');
          line.innerHTML = '<span class="se-resp-header-name">' + escHtml(name) + '</span>: ' + escHtml(value);
          hdrsDiv.appendChild(line);
        });
      } catch (e) { /* headers may not be iterable */ }

      if (hdrsDiv.children.length) {
        hdrsToggle.addEventListener('click', function() {
          hdrsDiv.classList.toggle('open');
          hdrsToggle.textContent = hdrsDiv.classList.contains('open') ? '\u25BE Response Headers' : '\u25B8 Response Headers';
        });
        container.appendChild(hdrsToggle);
        container.appendChild(hdrsDiv);
      }
    }

    // Body
    var bodyEl = el('pre', 'se-response-body');
    var isJson = false;
    try { JSON.parse(resp.body); isJson = true; } catch (e) {}

    if (isJson) {
      bodyEl.innerHTML = highlight(resp.body);
    } else {
      bodyEl.textContent = resp.body;
    }
    container.appendChild(bodyEl);
  }

  /* ═══ UTILITIES ════════════════════════════════════ */

  function escHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ═══ INIT ═════════════════════════════════════════ */

  function tryInit() {
    var spec = detect();
    if (spec) {
      buildPage(spec);
      return true;
    }
    return false;
  }

  if (tryInit()) return;

  // If URL looks like JSON but content wasn't ready, watch for it
  var looksLikeJson = location.pathname.endsWith('.json') ||
    (document.contentType && document.contentType.includes('json'));

  if (looksLikeJson) {
    var attempts = 0;
    var maxAttempts = 10;
    var observer = null;

    function retryDetect() {
      if (tryInit()) {
        if (observer) observer.disconnect();
        return;
      }
      attempts++;
      if (attempts < maxAttempts) {
        setTimeout(retryDetect, 200);
      } else if (observer) {
        observer.disconnect();
      }
    }

    // Watch for DOM changes (browser inserting the <pre> with JSON)
    observer = new MutationObserver(function() {
      if (tryInit()) {
        observer.disconnect();
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // Also poll as a fallback in case mutations don't fire
    setTimeout(retryDetect, 100);
  }

})();
