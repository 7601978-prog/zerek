/* Standalone Zerek rooms for the isolated review site. ES5 for older TV browsers. */
(function (global) {
  'use strict';

  var storagePrefix = 'zerek:review-room:';
  var enabled = /^(asel-review-zerek\.pages\.dev|localhost|127\.0\.0\.1)$/.test(global.location.hostname);
  var endpoint = '/api/review-room';
  var maxQueuedStates = 96;

  function roomCode(value) {
    value = String(value || '');
    return /^\d{6}$/.test(value) ? value : '';
  }

  function readStorage(key) {
    try { return global.sessionStorage.getItem(storagePrefix + key); } catch (_) { return null; }
  }

  function writeStorage(key, value) {
    try { global.sessionStorage.setItem(storagePrefix + key, value); } catch (_) {}
  }

  function unstore(key) {
    try { global.sessionStorage.removeItem(storagePrefix + key); } catch (_) {}
  }

  function forget(code) {
    unstore(code);
    if (readStorage('last-host') === code) unstore('last-host');
  }

  function errorOf(code, status) {
    var error = new Error(code || 'room_error');
    error.code = code || 'room_error';
    error.status = status || 0;
    error.transient = error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
    error.terminal = error.status === 401 || error.status === 403 || error.status === 404 || error.status === 410;
    return error;
  }

  // XMLHttpRequest has a real abort/timeout path even on old TVs lacking AbortController.
  // Every poll waits for the preceding request to finish before scheduling the next one.
  function request(body, token) {
    if (!enabled) return Promise.reject(errorOf('rooms_unavailable', 403));
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var done = false;
      function fail(error) {
        if (done) return;
        done = true;
        reject(error);
      }
      xhr.open('POST', endpoint, true);
      xhr.timeout = 8000;
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      xhr.onload = function () {
        if (done) return;
        var result;
        try { result = JSON.parse(xhr.responseText); } catch (_) { result = null; }
        if (xhr.status < 200 || xhr.status >= 300 || !result || result.ok !== true) {
          fail(errorOf(result && typeof result.error === 'string' ? result.error : 'room_request_failed', xhr.status >= 200 && xhr.status < 300 ? 502 : xhr.status));
          return;
        }
        done = true;
        resolve(result);
      };
      xhr.onerror = function () { fail(errorOf('network_error', 0)); };
      xhr.ontimeout = function () { fail(errorOf('network_timeout', 0)); };
      xhr.onabort = function () { fail(errorOf('network_aborted', 0)); };
      try { xhr.send(JSON.stringify(body)); } catch (_) { fail(errorOf('network_error', 0)); }
    });
  }

  function delay(ms) { return new Promise(function (resolve) { global.setTimeout(resolve, ms); }); }

  function retry(body, token, attempt, active) {
    return request(body, token).catch(function (error) {
      if (!error.transient || attempt >= 3 || (active && !active())) throw error;
      var wait = Math.min(2500, 350 * Math.pow(2, attempt)) + Math.floor(Math.random() * 200);
      return delay(wait).then(function () {
        if (active && !active()) throw errorOf('room_stopped', 400);
        return retry(body, token, attempt + 1, active);
      });
    });
  }

  function copy(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

  function validCursor(value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 && Math.floor(value) === value ? value : 0;
  }

  function requestId() {
    var bytes = new Uint8Array(16);
    var rng = global.crypto || global.msCrypto;
    if (rng && rng.getRandomValues) rng.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = '';
    for (var j = 0; j < bytes.length; j++) hex += ('0' + bytes[j].toString(16)).slice(-2);
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  function Session(packet, token, savedCursor) {
    this.code = roomCode(packet.code);
    this.me = packet.me;
    this.host = packet.host === true;
    this.screen = packet.screen === true;
    this.players = Array.isArray(packet.players) ? packet.players : [];
    this.state = packet.state || null;
    if (!this.code || typeof this.me !== 'string' || typeof token !== 'string' || !token) {
      throw errorOf('invalid_room_response', 502);
    }
    this._token = token;
    this._cursor = this.host ? Math.max(validCursor(savedCursor), validCursor(this.state && this.state._reviewCursor)) : 0;
    this._initialActions = packet.actions || [];
    this._handlers = null;
    this._active = false;
    this._stopped = false;
    this._generation = 0;
    this._pollTimer = null;
    this._polling = false;
    this._pollFailures = 0;
    this._roomSignature = '';
    this._stateVersion = -1;
    this._connection = '';
    this._stateQueue = [];
    this._writing = false;
    this._stateTimer = null;
    this._lastWrite = Promise.resolve();
    this._consumingSeq = 0;
    this._save();
  }

  Session.prototype._save = function () {
    writeStorage(this.code, JSON.stringify({token: this._token, cursor: this._cursor}));
    if (this.host) writeStorage('last-host', this.code);
  };

  Session.prototype.joinUrl = function () {
    return global.location.protocol + '//' + global.location.host + '/?room=' + encodeURIComponent(this.code);
  };

  Session.prototype._notify = function (name, payload) {
    if (this._handlers && typeof this._handlers[name] === 'function') return this._handlers[name](payload);
  };

  Session.prototype._connectionChanged = function (status, error) {
    if (this._connection === status) return;
    this._connection = status;
    this._notify('onConnection', {status: status, error: error || null, terminal: status === 'closed'});
  };

  Session.prototype._fatal = function (error, forgetToken) {
    if (this._stopped) return;
    this.stop();
    if (forgetToken) forget(this.code);
    this._connectionChanged('closed', error);
  };

  Session.prototype._snapshot = function (packet) {
    var room = {you: this.me, isHost: this.host, isScreen: this.screen, players: this.players, code: this.code};
    if (packet) {
      if (roomCode(packet.code) !== this.code || packet.me !== this.me || packet.host !== this.host || packet.screen !== this.screen) {
        throw errorOf('invalid_room_response', 502);
      }
      this.players = Array.isArray(packet.players) ? packet.players : [];
      room.players = this.players;
    }
    var signature = JSON.stringify(room);
    if (signature !== this._roomSignature) {
      this._roomSignature = signature;
      this._notify('onRoom', room);
    }
    var state = packet ? packet.state : this.state;
    if (!state || typeof state.k !== 'number' || state.k <= this._stateVersion) return;
    if (this.host && validCursor(state._reviewCursor) > this._cursor) {
      this._cursor = validCursor(state._reviewCursor);
      this._save();
    }
    this._stateVersion = state.k;
    this.state = state;
    this._notify('onState', {state: copy(state)});
  };

  // The TV consumes queued player intentions in order. A state publication made by
  // onAction includes the cursor, so reconnect/reload cannot toggle a setting twice
  // if the write reached the server just before the local tab closed.
  Session.prototype._consume = function (items) {
    var self = this;
    if (!this.host || !Array.isArray(items) || !items.length) return Promise.resolve();
    var ordered = items.slice().sort(function (a, b) { return a.seq - b.seq; });
    var chain = Promise.resolve();
    ordered.forEach(function (item) {
      chain = chain.then(function () {
        if (!self._active || self._stopped || !item || validCursor(item.seq) <= self._cursor) return;
        self._consumingSeq = validCursor(item.seq);
        var outcome;
        try { outcome = self._notify('onAction', {from: item.from, data: item.data}); }
        catch (error) { self._consumingSeq = 0; throw error; }
        return Promise.resolve(outcome).then(function () { return self._lastWrite; }).then(function () {
          self._cursor = Math.max(self._cursor, validCursor(item.seq));
          self._save();
          self._consumingSeq = 0;
        }, function (error) { self._consumingSeq = 0; throw error; });
      });
    });
    return chain;
  };

  Session.prototype._schedulePoll = function (ms) {
    var self = this;
    global.clearTimeout(this._pollTimer);
    if (!this._active || this._stopped) return;
    this._pollTimer = global.setTimeout(function () { self._poll(); }, ms);
  };

  Session.prototype._poll = function () {
    var self = this;
    if (this._polling || !this._active || this._stopped) return;
    this._polling = true;
    var generation = this._generation;
    var body = {op: 'poll', code: this.code, cursor: this._cursor};
    request(body, this._token).then(function (packet) {
      if (!self._active || self._generation !== generation) return;
      self._snapshot(packet);
      self._pollFailures = 0;
      self._connectionChanged('connected');
      return self._consume(packet.actions);
    }).then(function () {
      self._polling = false;
      if (self._generation === generation) self._schedulePoll((self.host ? 650 : 900) + Math.floor(Math.random() * 120));
    }, function (error) {
      self._polling = false;
      if (!self._active || self._generation !== generation) return;
      if (error.terminal) { self._fatal(error, true); return; }
      self._pollFailures++;
      self._connectionChanged('reconnecting', error);
      var backoff = Math.min(8000, 600 * Math.pow(2, Math.min(5, self._pollFailures)));
      self._schedulePoll(backoff + Math.floor(Math.random() * 400));
    });
  };

  Session.prototype.activate = function (handlers) {
    if (this._stopped || this._active) return;
    this._handlers = handlers || {};
    this._active = true;
    this._generation++;
    this._snapshot(null);
    this._connectionChanged('connected');
    var self = this;
    this._consume(this._initialActions).then(function () {
      self._initialActions = [];
      self._schedulePoll(0);
    }, function (error) {
      self._initialActions = [];
      self._connectionChanged('reconnecting', error);
      self._schedulePoll(1000);
    });
  };

  Session.prototype._pumpState = function () {
    var self = this;
    if (this._writing || this._stopped || !this._stateQueue.length) return;
    this._writing = true;
    var item = this._stateQueue[0];
    retry({op: 'state', code: this.code, state: item.state}, this._token, 0, function () { return !self._stopped; }).then(function (packet) {
      if (self._stopped) return;
      self._writing = false;
      self._stateQueue.shift();
      item.resolve(packet);
      try {
        self._snapshot(packet);
        self._connectionChanged('connected');
      } catch (error) {
        self._connectionChanged('reconnecting', error);
      }
      self._pumpState();
    }, function (error) {
      self._writing = false;
      if (self._stopped) return;
      if (error.transient) {
        // Retry a bounded burst, retain the snapshot/cursor, then retry after a pause.
        self._connectionChanged('reconnecting', error);
        self._stateTimer = global.setTimeout(function () { self._pumpState(); }, 3000 + Math.floor(Math.random() * 500));
      } else {
        // Continuing after an invalid/conflicting state would advance the cursor
        // without a durable state. Stop and let the user reload the saved session.
        self._fatal(error, error.terminal);
      }
    });
  };

  Session.prototype.setState = function (value) {
    if (!this.host || this._stopped) return Promise.reject(errorOf('host_required', 403));
    if (this._stateQueue.length >= maxQueuedStates) {
      var overflow = errorOf('room_state_queue_full', 503);
      this._fatal(overflow, false);
      return Promise.reject(overflow);
    }
    var state = copy(value);
    if (!state || typeof state.k !== 'number') return Promise.reject(errorOf('invalid_room_state', 400));
    state._reviewCursor = Math.max(this._cursor, this._consumingSeq);
    var self = this;
    var result = new Promise(function (resolve, reject) {
      self._stateQueue.push({state: state, resolve: resolve, reject: reject});
    });
    this._lastWrite = result;
    // The existing quiz publisher is fire-and-forget; notify status without an
    // unhandled promise rejection. Explicit callers can still await this promise.
    result.catch(function () {});
    this._pumpState();
    return result;
  };

  Session.prototype.action = function (data) {
    var self = this;
    if (this.host || this._stopped) return Promise.reject(errorOf('player_required', 403));
    var body = {op: 'action', code: this.code, data: copy(data), requestId: requestId()};
    return retry(body, this._token, 0, function () { return !self._stopped; }).then(function (packet) {
      if (!self._stopped) {
        self._snapshot(packet);
        self._connectionChanged('connected');
      }
      return packet;
    }, function (error) {
      if (error.terminal) self._fatal(error, true);
      else if (error.transient) self._connectionChanged('reconnecting', error);
      throw error;
    });
  };

  Session.prototype.stop = function () {
    if (this._stopped) return;
    this._active = false;
    this._stopped = true;
    this._generation++;
    global.clearTimeout(this._pollTimer);
    global.clearTimeout(this._stateTimer);
    var error = errorOf('room_stopped', 400);
    this._stateQueue.splice(0).forEach(function (item) { item.reject(error); });
  };

  Session.prototype._end = function (op) {
    var self = this;
    this.stop();
    return retry({op: op, code: this.code}, this._token, 0).then(function (packet) {
      forget(self.code);
      return packet;
    }, function (error) {
      if (error.terminal) { forget(self.code); return null; }
      throw error;
    });
  };

  Session.prototype.close = function () {
    if (!this.host) return Promise.reject(errorOf('host_required', 403));
    return this._end('close');
  };
  Session.prototype.leave = function () { return this.host ? this.close() : this._end('leave'); };

  function create(name) {
    var body = {op: 'create'};
    if (name !== undefined) body.name = String(name).trim();
    return request(body).then(function (packet) { return new Session(packet, packet.token, 0); });
  }

  function join(code, name) {
    code = roomCode(code);
    if (!code) return Promise.reject(errorOf('invalid_room_code', 400));
    return request({op: 'join', code: code, name: String(name || '').trim()}).then(function (packet) {
      return new Session(packet, packet.token, 0);
    });
  }

  function resume(code) {
    code = roomCode(code || readStorage('last-host'));
    if (!code) return Promise.resolve(null);
    var saved;
    try { saved = JSON.parse(readStorage(code) || 'null'); } catch (_) { saved = null; }
    if (!saved || typeof saved.token !== 'string' || !saved.token) return Promise.resolve(null);
    return retry({op: 'poll', code: code, cursor: validCursor(saved.cursor)}, saved.token, 0).then(function (packet) {
      return new Session(packet, saved.token, validCursor(saved.cursor));
    }, function (error) {
      if (error.terminal) { forget(code); return null; }
      throw error;
    });
  }

  global.ZerekReviewRooms = {enabled: enabled, create: create, join: join, resume: resume};
}(window));
