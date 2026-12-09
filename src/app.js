/**
 * INIL — Analog Link Turntable Studio Main Controller
 */
(function () {
  'use strict';

  var Links = window.InilLinks;
  var FX = window.InilAudioFX;
  var EngineFactory = window.InilPlayerEngine;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var clamp = function (v, min, max) { return Math.min(max, Math.max(min, v)); };
  var reducedMotion = function () {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  };
  var esc = function (value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  var fmtTime = function (sec) {
    if (!isFinite(sec) || sec <= 0) return '--:--';
    var total = Math.floor(sec);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  };
  var makeId = function () {
    return 'rec-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  };

  var LS = {
    records: 'inil.collection.v1',
    current: 'inil.current.v1',
    onboarded: 'inil.onboarded.v1'
  };
  var ROUTES = ['onboarding', 'deck', 'add', 'shelf', 'about', 'immersive'];
  var DECK_ROUTES = ['deck', 'add', 'immersive'];
  var ARM_REST = 11;
  var ARM_START = 35.5;
  var ARM_END = 44.5;

  var PALETTES = [
    ['#C4452B', '#5A2216'], ['#C9A461', '#6D5226'], ['#3D5E53', '#1C302A'],
    ['#8C582B', '#3E2510'], ['#2E4A68', '#15273B'], ['#9F4332', '#4B1D13'],
    ['#6B684C', '#2F2F1D'], ['#7C392A', '#3B180F'], ['#4F5D6E', '#232B36']
  ];

  function hashStr(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function coverVars(key) {
    var h = hashStr(String(key || 'inil'));
    var p = PALETTES[h % PALETTES.length];
    return {
      c1: p[0], c2: p[1],
      rot: h % 360,
      tilt: (((h >> 3) % 7) - 3) * 0.45,
      code: 'INL-' + (1000 + (h % 9000))
    };
  }

  function seedRecords() {
    var now = Date.now();
    return [
      {
        id: 'seed-queen', provider: 'youtube', kind: 'video',
        sourceId: 'fJ9rUzIMcZQ', videoId: 'fJ9rUzIMcZQ',
        canonicalUrl: 'https://www.youtube.com/watch?v=fJ9rUzIMcZQ',
        artworkUrl: 'https://i.ytimg.com/vi/fJ9rUzIMcZQ/hqdefault.jpg',
        title: 'Bohemian Rhapsody', channel: 'Queen Official', duration: '5:59',
        side: 'A', addedAt: now - 4000
      },
      {
        id: 'seed-spotify', provider: 'spotify', kind: 'track',
        sourceId: '4cOdK2wGLETKBW3PvgPWqT',
        uri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
        canonicalUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
        embedUrl: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT?utm_source=generator&theme=0',
        artworkUrl: 'https://i.scdn.co/image/ab67616d0000b2735755e164993798e0c9ef7d7a',
        title: 'Never Gonna Give You Up', channel: 'Spotify · Rick Astley', duration: '3:33',
        side: 'A', addedAt: now - 3000
      },
      {
        id: 'seed-daft', provider: 'youtube', kind: 'video',
        sourceId: '5NV6Rdv1a3I', videoId: '5NV6Rdv1a3I',
        canonicalUrl: 'https://www.youtube.com/watch?v=5NV6Rdv1a3I',
        artworkUrl: 'https://i.ytimg.com/vi/5NV6Rdv1a3I/hqdefault.jpg',
        title: 'Get Lucky', channel: 'Daft Punk', duration: '4:09',
        side: 'A', addedAt: now - 2000
      },
      {
        id: 'seed-sc', provider: 'soundcloud', kind: 'track',
        sourceId: 'https://soundcloud.com/forss/flickermood',
        canonicalUrl: 'https://soundcloud.com/forss/flickermood',
        artworkUrl: '',
        title: 'Flickermood', channel: 'SoundCloud · Forss', duration: '3:28',
        side: 'B', addedAt: now - 1000
      }
    ];
  }

  var state = {
    route: 'deck',
    records: [],
    currentId: null,
    playing: false,
    started: false,
    fallbackReason: '',
    blockedId: null,
    liveTime: 0,
    liveDuration: 0,
    rpm: 33.3,
    pitch: 0,
    crackle: false,
    embedInteractive: false,
    shelfFilter: 'all',
    addSide: 'A',
    deleteAsk: null,
    resetAsk: false,
    add: { status: 'empty', parsedList: [], text: '', meta: null, duplicate: null },
    physics: {
      angle: 0,
      velocity: 0,
      strobe: 0,
      scratching: false,
      lastFrame: 0
    }
  };

  var el = {};
  var engine = null;
  var sessionObjectUrls = [];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function writeRecords() {
    var persistable = state.records.filter(function (r) { return !r.ephemeral; });
    try { localStorage.setItem(LS.records, JSON.stringify(persistable)); } catch (e) {}
  }

  function loadRecords() {
    var raw = lsGet(LS.records);
    if (raw === null) {
      var seeds = seedRecords();
      state.records = seeds;
      writeRecords();
      return seeds;
    }
    try {
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return seedRecords();
      return parsed.filter(function (r) { return r && r.id && r.provider && r.title; });
    } catch (e) {
      return seedRecords();
    }
  }

  function currentRecord() {
    for (var i = 0; i < state.records.length; i++) {
      if (state.records[i].id === state.currentId) return state.records[i];
    }
    return null;
  }

  function effectiveRpm() {
    return state.rpm * (1 + state.pitch / 100);
  }

  function playbackRate() {
    var base = state.rpm === 45 ? 1.35 : 1;
    var rate = base * (1 + state.pitch / 100);
    return clamp(rate, 0.5, 2.0);
  }

  function isVideoCenterRecord(rec) {
    if (!rec) return false;
    return !!(rec.mirrorVideoId || rec.provider === 'youtube' || rec.provider === 'vimeo' ||
      (rec.provider === 'soundcloud' && state.embedInteractive) ||
      (rec.provider === 'spotify' && state.embedInteractive) ||
      (rec.provider === 'apple' && !rec.previewUrl));
  }

  function metaLine(rec) {
    var parts = [];
    var pInfo = Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider];
    if (pInfo) parts.push(rec.mirrorVideoId ? 'Spotify → YT' : pInfo.label);
    if (rec.channel) parts.push(rec.channel);
    var dur = (rec.id === state.currentId && state.liveDuration > 0) ? fmtTime(state.liveDuration) : rec.duration;
    if (dur) parts.push(dur);
    return parts.join(' · ');
  }

  /* ============================================================
     Routing
     ============================================================ */
  function routeFromHash() {
    var raw = String(location.hash || '').replace(/^#\/?/, '').split('?')[0].trim();
    return ROUTES.indexOf(raw) !== -1 ? raw : null;
  }

  var lastRoute = null;
  function renderRoute() {
    var route = state.route;
    document.body.dataset.route = route;
    el.scrOnboarding.hidden = route !== 'onboarding';
    el.scrDeck.hidden = DECK_ROUTES.indexOf(route) === -1;
    el.scrShelf.hidden = route !== 'shelf';
    el.scrAbout.hidden = route !== 'about';
    el.sheetLayer.hidden = route !== 'add';
    el.scrDeck.classList.toggle('is-immersive', route === 'immersive');

    if (route === 'add' && lastRoute !== 'add') openSheet();
    else if (route !== 'add' && lastRoute === 'add') closeSheet();
    lastRoute = route;

    if (route !== 'onboarding' && lsGet(LS.onboarded) !== '1') lsSet(LS.onboarded, '1');

    renderDeck();
    if (DECK_ROUTES.indexOf(route) !== -1) syncPlayer();
    if (route === 'shelf') renderShelf();
    if (route === 'about') renderAbout();
  }

  function navigate(route) {
    if (ROUTES.indexOf(route) === -1) route = 'deck';
    var nextHash = '#/' + route;
    state.route = route;
    if (location.hash !== nextHash) {
      try { history.pushState(null, '', nextHash); } catch (e) { location.hash = nextHash; }
    }
    renderRoute();
  }

  /* ============================================================
     Deck & Hardware Render
     ============================================================ */
  function updateArmGeometry() {
    if (!el.tonearmArm || state.physics.scratching) return;
    if (!state.playing) {
      el.tonearmArm.style.setProperty('--arm-rot', ARM_REST + 'deg');
      return;
    }
    var frac = (state.liveDuration > 0) ? clamp(state.liveTime / state.liveDuration, 0, 1) : 0;
    var deg = ARM_START + frac * (ARM_END - ARM_START);
    el.tonearmArm.style.setProperty('--arm-rot', deg.toFixed(2) + 'deg');
  }

  function setChip(text, name) {
    if (el.chipState) {
      el.chipState.dataset.state = name;
      el.chipStateText.textContent = text;
    }
    if (el.immChip) {
      el.immChip.dataset.state = name;
      el.immChipText.textContent = text;
    }
  }

  function applyArtNode(node, rec) {
    if (!node || !rec) return;
    var v = coverVars(rec.sourceId || rec.id);
    node.style.setProperty('--c1', v.c1);
    node.style.setProperty('--c2', v.c2);
    node.style.setProperty('--rot', v.rot + 'deg');
    if (rec.artworkUrl) {
      node.style.backgroundImage = 'url("' + rec.artworkUrl.replace(/"/g, '%22') + '")';
    } else {
      node.style.backgroundImage = '';
    }
  }

  function renderDeck() {
    var rec = currentRecord();
    var fallback = !!(rec && state.blockedId === rec.id);
    var playing = !!(state.playing && !fallback);

    el.platter.classList.toggle('is-playing', playing);
    el.tonearm.classList.toggle('is-on', playing);
    updateArmGeometry();

    var stateName = playing ? 'playing' : ((state.started && rec) ? 'paused' : 'up');
    var stateText = playing ? '재생 중' : ((state.started && rec) ? '일시정지' : '바늘 올림');
    setChip(stateText, stateName);

    if (el.chipSide) el.chipSide.textContent = 'SIDE ' + ((rec && rec.side) || 'A');
    if (el.chipRpm) el.chipRpm.textContent = effectiveRpm().toFixed(1) + ' RPM';
    if (el.sideFlipText) el.sideFlipText.textContent = 'SIDE ' + ((rec && rec.side) || 'A');
    if (el.rpm33) el.rpm33.classList.toggle('is-active', state.rpm === 33.3);
    if (el.rpm45) el.rpm45.classList.toggle('is-active', state.rpm === 45);
    if (el.pitchVal) el.pitchVal.textContent = (state.pitch > 0 ? '+' : '') + state.pitch.toFixed(1) + '%';
    if (el.btnCrackle) {
      el.btnCrackle.classList.toggle('is-on', state.crackle);
      el.btnCrackle.setAttribute('aria-pressed', String(state.crackle));
    }

    var pInfo = rec ? Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider] : null;
    el.deckProviderText.textContent = pInfo ? (rec.mirrorVideoId ? 'SPOTIFY + YOUTUBE MIRROR' : pInfo.label.toUpperCase()) : 'NONE';
    el.deckTitle.textContent = rec ? rec.title : '아직 올린 판이 없어요';
    el.deckMeta.textContent = rec ? metaLine(rec) : '링크를 추가하면 판이 이 위에 올라갑니다.';
    el.railTitle.textContent = rec ? rec.title : '아직 올린 판이 없어요';

    var showEmbedBtn = !!(rec && !rec.mirrorVideoId && (rec.provider === 'spotify' || rec.provider === 'soundcloud' || rec.provider === 'apple'));
    el.btnEmbedView.hidden = !showEmbedBtn;
    el.btnEmbedView.classList.toggle('is-on', state.embedInteractive);

    var showMirrorBtn = !!(rec && (rec.provider === 'spotify' || rec.provider === 'apple'));
    el.btnMirror.hidden = !showMirrorBtn;
    if (showMirrorBtn) {
      el.btnMirror.textContent = rec.mirrorVideoId ? 'YouTube 소스 변경' : 'YouTube 소스 연결';
    }

    el.deckNote.classList.toggle('is-error', fallback);
    if (!rec) {
      el.deckNote.textContent = '판이 비어 있어요. 링크를 추가하면 바늘이 떨어집니다.';
    } else if (fallback) {
      el.deckNote.textContent = '이 링크는 임베드 재생이 제한되었어요. YouTube 소스 연결 또는 다시 시도를 눌러보세요.';
    } else if (rec.provider === 'spotify' && !rec.mirrorVideoId) {
      el.deckNote.textContent = playing ? '스포티파이 트랙이 회전 중입니다. "임베드 조작"으로 위젯을 직접 조작할 수 있어요.' : '바늘을 내리면 스포티파이 임베드가 재생됩니다. (미로그인 시 30초 미리듣기)';
    } else {
      el.deckNote.textContent = playing ? '바늘을 올리거나 판을 터치하면 멈춥니다.' : '바늘을 내리면 재생됩니다. 검은 LP 홈을 드래그해 스크래치할 수 있어요.';
    }

    var playLabel = !rec ? '판 만들기' : (fallback ? '다시 시도' : (playing ? '일시정지' : '재생'));
    el.btnPlay.textContent = playLabel;
    el.railPrev.disabled = state.records.length <= 1;
    el.railNext.disabled = state.records.length <= 1;
    el.btnImmersive.disabled = !rec;

    var label = el.label;
    label.classList.toggle('is-empty', !rec);
    label.classList.toggle('is-fallback', fallback);
    label.classList.toggle('is-ready', !!(rec && engine && engine.isReady() && !fallback));
    label.classList.toggle('is-video-mode', isVideoCenterRecord(rec));
    label.classList.toggle('is-interactive', !!(rec && (state.embedInteractive || (rec.provider === 'apple' && !rec.previewUrl))));

    if (rec) {
      applyArtNode(el.labelCoverArt, rec);
      el.labelCoverTitle.textContent = rec.title;
      el.labelCoverNote.textContent = fallback ? '재생 불가 · 표지로 표시' : '';
      el.sleeveCard.hidden = false;
      applyArtNode(el.sleeveArt, rec);
      el.sleeveFoot.textContent = rec.channel || (pInfo ? pInfo.label : '');
    } else {
      el.sleeveCard.hidden = true;
    }

    updateRail();
    FX.setCrackle(state.crackle, playing);
  }

  function updateRail() {
    var rec = currentRecord();
    var d = state.liveDuration > 0 ? state.liveDuration : 0;
    if (d > 0 && state.liveTime > 0) {
      el.railTime.textContent = fmtTime(state.liveTime) + ' / ' + fmtTime(d);
      var pct = clamp((state.liveTime / d) * 100, 0, 100);
      el.railFill.style.width = pct + '%';
      el.railProgress.setAttribute('aria-valuenow', String(Math.round(pct)));
    } else if (d > 0) {
      el.railTime.textContent = '0:00 / ' + fmtTime(d);
      el.railFill.style.width = '0%';
    } else {
      el.railTime.textContent = rec && rec.duration ? '--:-- / ' + rec.duration : '--:--';
      el.railFill.style.width = '0%';
    }
    updateArmGeometry();
  }

  /* ============================================================
     Player Synchronization
     ============================================================ */
  var mountedRecKey = '';

  function initEngine() {
    engine = EngineFactory.createEngine({
      onReady: function (meta) {
        if (meta && meta.duration > 0) state.liveDuration = meta.duration;
        var rec = currentRecord();
        if (rec && meta) {
          var patch = {};
          if (meta.title && (!rec.title || rec.title.indexOf('YouTube') === 0 || rec.title.indexOf('Spotify') === 0)) {
            patch.title = meta.title;
          }
          if (meta.channel && (!rec.channel || rec.channel.indexOf('youtu.be/') === 0)) {
            patch.channel = meta.channel;
          }
          if (Object.keys(patch).length) updateRecord(rec.id, patch);
        }
        renderDeck();
      },
      onMeta: function (meta) {
        var rec = currentRecord();
        if (!rec || !meta) return;
        var patch = {};
        if (meta.title && rec.title !== meta.title) patch.title = meta.title;
        if (meta.channel && rec.channel !== meta.channel) patch.channel = meta.channel;
        if (meta.artworkUrl && !rec.artworkUrl) patch.artworkUrl = meta.artworkUrl;
        if (Object.keys(patch).length) updateRecord(rec.id, patch);
      },
      onState: function (st) {
        if (st === 'playing') {
          state.playing = true;
          state.started = true;
        } else if (st === 'paused') {
          state.playing = false;
        } else if (st === 'ended') {
          state.playing = false;
          state.started = true;
          FX.playStylusLift();
          if (state.records.length > 1) {
            stepRecord(1);
            return;
          }
        }
        renderDeck();
      },
      onProgress: function (t, d) {
        state.liveTime = t || 0;
        if (d > 0) state.liveDuration = d;
        updateRail();
      },
      onFallback: function (reason) {
        var rec = currentRecord();
        state.blockedId = rec ? rec.id : null;
        state.fallbackReason = reason || 'default';
        state.playing = false;
        state.started = false;
        renderDeck();
      }
    });
  }

  function syncPlayer() {
    var rec = currentRecord();
    if (!rec) {
      mountedRecKey = '';
      if (engine) engine.destroy();
      renderDeck();
      return;
    }
    var key = rec.id + '|' + (rec.mirrorVideoId || '') + '|' + (rec.audioUrl || '');
    if (key === mountedRecKey) return;
    mountedRecKey = key;
    state.blockedId = null;
    state.fallbackReason = '';
    if (!engine) initEngine();
    engine.mount(el.labelPlayer, rec, {
      wantPlay: state.playing,
      rate: playbackRate(),
      volume: 92
    });
    renderDeck();
  }

  function triggerCueAnim() {
    if (!el.tonearm) return;
    el.tonearm.classList.add('is-cueing');
    setTimeout(function () { el.tonearm.classList.remove('is-cueing'); }, 220);
  }

  function playDeck() {
    var rec = currentRecord();
    if (!rec) { navigate('add'); return; }
    if (state.blockedId === rec.id) {
      state.blockedId = null;
      mountedRecKey = '';
    }
    triggerCueAnim();
    FX.playStylusDrop();
    state.playing = true;
    state.started = true;
    syncPlayer();
    if (engine) engine.play();
    renderDeck();
  }

  function pauseDeck() {
    triggerCueAnim();
    FX.playStylusLift();
    state.playing = false;
    if (engine) engine.pause();
    renderDeck();
  }

  function togglePlayback() {
    if (!currentRecord()) { navigate('add'); return; }
    if (state.playing) pauseDeck();
    else playDeck();
  }

  function setCurrent(id) {
    if (id === state.currentId) return;
    state.currentId = id || null;
    lsSet(LS.current, state.currentId || '');
    state.playing = false;
    state.started = false;
    state.liveTime = 0;
    state.liveDuration = 0;
    state.blockedId = null;
    state.embedInteractive = false;
    mountedRecKey = '';
    if (engine) engine.destroy();
  }

  function updateRecord(id, patch) {
    for (var i = 0; i < state.records.length; i++) {
      if (state.records[i].id === id) {
        Object.assign(state.records[i], patch);
        writeRecords();
        renderDeck();
        if (state.route === 'shelf') renderShelf();
        return;
      }
    }
  }

  function removeRecord(id) {
    state.records = state.records.filter(function (r) { return r.id !== id; });
    writeRecords();
    if (state.currentId === id) {
      setCurrent(state.records[0] ? state.records[0].id : null);
    }
    renderShelf();
    renderDeck();
    toast('판을 선반에서 내렸어요.');
  }

  function stepRecord(delta) {
    var list = state.records;
    if (!list.length) { navigate('add'); return; }
    var idx = 0;
    for (var i = 0; i < list.length; i++) if (list[i].id === state.currentId) idx = i;
    var next = list[(idx + delta + list.length) % list.length];
    setCurrent(next.id);
    if (state.route !== 'deck' && state.route !== 'immersive') navigate('deck');
    playDeck();
  }

  /* ============================================================
     Physics Loop (Platter Inertia, Strobe, Cover Spin, Groove Ring)
     ============================================================ */
  function startPhysicsLoop() {
    var vizCtx = el.grooveViz ? el.grooveViz.getContext('2d') : null;

    function tick(now) {
      var dt = state.physics.lastFrame ? Math.min(0.05, (now - state.physics.lastFrame) / 1000) : 0.016;
      state.physics.lastFrame = now;

      if (!reducedMotion()) {
        if (!state.physics.scratching) {
          var targetVel = state.playing ? (effectiveRpm() * 6) : 0; // 33.3 RPM = 200 deg/s
          var tau = state.playing ? 0.32 : 0.85;
          var alpha = 1 - Math.exp(-dt / tau);
          state.physics.velocity += (targetVel - state.physics.velocity) * alpha;
          if (!state.playing && Math.abs(state.physics.velocity) < 0.4) state.physics.velocity = 0;
          state.physics.angle = (state.physics.angle + state.physics.velocity * dt) % 360;
          state.physics.strobe = (state.physics.strobe - state.physics.velocity * 0.35 * dt) % 360;
        }

        if (el.disc) el.disc.style.transform = 'rotate(' + state.physics.angle.toFixed(2) + 'deg)';
        if (el.platterStrobe) el.platterStrobe.style.transform = 'rotate(' + state.physics.strobe.toFixed(2) + 'deg)';
        if (el.sheen) el.sheen.style.transform = 'rotate(' + (state.physics.angle * 0.22).toFixed(2) + 'deg)';

        // Rotate printed album cover on label when not in video mode
        var rec = currentRecord();
        if (el.labelCover && !isVideoCenterRecord(rec)) {
          el.labelCover.style.transform = 'rotate(' + state.physics.angle.toFixed(2) + 'deg)';
        } else if (el.labelCover) {
          el.labelCover.style.transform = 'rotate(0deg)';
        }
      }

      // Draw harmonic brass groove ring around label
      if (vizCtx && el.grooveViz && DECK_ROUTES.indexOf(state.route) !== -1) {
        var w = el.grooveViz.width;
        var h = el.grooveViz.height;
        var cx = w / 2;
        var cy = h / 2;
        var baseR = w * 0.415;
        vizCtx.clearRect(0, 0, w, h);

        var bars = 48;
        var spec = FX.sampleSpectrum(bars, state.playing, now / 1000);
        vizCtx.lineWidth = 2;
        for (var i = 0; i < bars; i++) {
          var a = (i / bars) * Math.PI * 2 + (state.physics.angle * Math.PI) / 180;
          var amp = spec[i] * (state.playing ? 15 : 3);
          var x1 = cx + Math.cos(a) * baseR;
          var y1 = cy + Math.sin(a) * baseR;
          var x2 = cx + Math.cos(a) * (baseR + amp);
          var y2 = cy + Math.sin(a) * (baseR + amp);
          vizCtx.strokeStyle = state.playing
            ? 'rgba(201, 164, 97, ' + (0.28 + spec[i] * 0.55).toFixed(2) + ')'
            : 'rgba(201, 164, 97, 0.14)';
          vizCtx.beginPath();
          vizCtx.moveTo(x1, y1);
          vizCtx.lineTo(x2, y2);
          vizCtx.stroke();
        }
      }

      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* ============================================================
     Add Sheet (Multi-Link + Live oEmbed + Local Audio + Mirror)
     ============================================================ */
  var evalSeq = 0;

  function evaluateAddInput(raw) {
    var text = String(raw || '').trim();
    state.add.text = text;
    var seq = ++evalSeq;

    if (!text) {
      state.add.status = 'empty';
      state.add.parsedList = [];
      state.add.meta = null;
      el.mirrorBox.hidden = true;
      renderAdd();
      return;
    }

    var list = Links.parseMany(text);
    if (!list.length) {
      state.add.status = 'error';
      state.add.parsedList = [];
      state.add.meta = null;
      el.mirrorBox.hidden = true;
      renderAdd();
      return;
    }

    state.add.parsedList = list;
    state.add.status = 'loading';
    state.add.meta = null;
    var first = list[0];
    el.mirrorBox.hidden = !(list.length === 1 && (first.provider === 'spotify' || first.provider === 'apple'));
    renderAdd();

    if (list.length === 1) {
      Links.fetchMetadata(first).then(function (meta) {
        if (seq !== evalSeq) return;
        state.add.status = 'preview';
        state.add.meta = meta;
        renderAdd();
      });
    } else {
      state.add.status = 'preview';
      renderAdd();
    }
  }

  function renderAdd() {
    var st = state.add;
    el.createBtn.disabled = st.status !== 'preview';
    var html = '';

    if (st.status === 'empty') {
      html = '<p class="t-body" style="font-size:12.5px;color:var(--text-dim)">YouTube, Spotify, SoundCloud, Apple Music, Vimeo, .mp3/.m4a 주소를 지원합니다.</p>';
    } else if (st.status === 'loading') {
      html = '<p class="t-mono" style="font-size:12px;color:var(--brass)">메타데이터와 앨범 커버를 불러오는 중…</p>';
    } else if (st.status === 'error') {
      html = '<div class="add-error"><svg class="icon" aria-hidden="true"><use href="#i-alert"/></svg><span>지원하는 음악 링크 형식이 아니에요. 주소를 확인해 주세요.</span></div>';
    } else if (st.status === 'preview') {
      if (st.parsedList.length > 1) {
        html = '<div class="add-preview"><div class="add-preview__text">' +
          '<span class="t-mono" style="color:var(--brass);font-size:11px">BATCH IMPORT</span>' +
          '<span class="add-preview__title">' + st.parsedList.length + '개의 링크가 인식되었어요</span>' +
          '<span class="add-preview__meta">한 번에 모두 컬렉션에 추가하고 첫 번째 판을 올립니다.</span>' +
          '</div></div>';
      } else {
        var p = st.parsedList[0];
        var m = st.meta || {};
        var pInfo = Links.PROVIDERS[p.provider];
        var v = coverVars(p.sourceId);
        var artStyle = m.artworkUrl
          ? 'background-image:url(\'' + esc(m.artworkUrl) + '\')'
          : '--c1:' + v.c1 + ';--c2:' + v.c2 + ';--rot:' + v.rot + 'deg';
        html =
          '<div class="add-preview">' +
            '<div class="mini-disc" aria-hidden="true">' +
              '<span class="mini-disc__label"><span class="mini-disc__art art-bg" style="' + artStyle + '"></span></span>' +
            '</div>' +
            '<div class="add-preview__text">' +
              '<span class="provider-tag" style="width:fit-content;--p-col:' + pInfo.color + '"><span class="provider-tag__dot"></span>' + esc(pInfo.label) + '</span>' +
              '<span class="add-preview__title">' + esc(m.title || p.defaultTitle) + '</span>' +
              '<span class="add-preview__meta">' + esc(m.channel || p.defaultChannel) + '</span>' +
            '</div>' +
          '</div>';
      }
    }
    el.addState.innerHTML = html;
  }

  function openSheet() {
    el.sheetLayer.hidden = false;
    el.sheetLayer.classList.toggle('is-wide', window.innerWidth >= 900);
    state.add = { status: 'empty', parsedList: [], text: '', meta: null };
    el.linkInput.value = '';
    el.mirrorInput.value = '';
    el.mirrorBox.hidden = true;
    renderAdd();
    requestAnimationFrame(function () {
      el.sheetLayer.classList.add('is-open');
      try { el.linkInput.focus({ preventScroll: true }); } catch (e) {}
    });
  }

  function closeSheet() {
    el.sheetLayer.classList.remove('is-open');
    el.sheetLayer.hidden = true;
  }

  function createPlatesFromAdd() {
    var st = state.add;
    if (st.status !== 'preview' || !st.parsedList.length) return;
    var list = st.parsedList;
    var created = [];
    var mirrorRaw = (el.mirrorInput.value || '').trim();
    var mirrorParsed = mirrorRaw ? Links.parseLink(mirrorRaw) : null;
    var mirrorVideoId = (mirrorParsed && mirrorParsed.provider === 'youtube') ? mirrorParsed.videoId : '';

    list.forEach(function (parsed, idx) {
      var meta = (idx === 0 && st.meta) ? st.meta : {};
      var rec = {
        id: makeId(),
        provider: parsed.provider,
        kind: parsed.kind,
        sourceId: parsed.sourceId,
        videoId: parsed.videoId || '',
        uri: parsed.uri || '',
        canonicalUrl: parsed.canonicalUrl,
        embedUrl: parsed.embedUrl || '',
        audioUrl: parsed.audioUrl || '',
        previewUrl: meta.previewUrl || '',
        mirrorVideoId: idx === 0 ? mirrorVideoId : '',
        artworkUrl: meta.artworkUrl || parsed.artworkUrl || '',
        title: meta.title || parsed.defaultTitle,
        channel: meta.channel || parsed.defaultChannel,
        duration: meta.durationSec ? fmtTime(meta.durationSec) : '',
        side: state.addSide,
        addedAt: Date.now() + idx
      };
      state.records.push(rec);
      created.push(rec);

      if (list.length > 1) {
        Links.fetchMetadata(parsed).then(function (fetched) {
          updateRecord(rec.id, {
            title: fetched.title || rec.title,
            channel: fetched.channel || rec.channel,
            artworkUrl: fetched.artworkUrl || rec.artworkUrl,
            previewUrl: fetched.previewUrl || rec.previewUrl
          });
        });
      }
    });

    writeRecords();
    var firstRec = created[0];
    var mini = el.addState.querySelector('.mini-disc');
    var rect = mini ? mini.getBoundingClientRect() : null;
    setCurrent(firstRec.id);
    navigate('deck');
    toast(created.length > 1 ? created.length + '장의 판을 추가했어요.' : '새 판을 플래터에 올렸어요.');
    flyToPlatter(rect, firstRec, function () { playDeck(); });
  }

  function handleLocalFiles(files) {
    if (!files || !files.length) return;
    var first = null;
    Array.prototype.forEach.call(files, function (file, idx) {
      var url = URL.createObjectURL(file);
      sessionObjectUrls.push(url);
      var cleanName = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
      var rec = {
        id: makeId(),
        provider: 'audio',
        kind: 'local',
        sourceId: file.name + '-' + file.size,
        canonicalUrl: url,
        audioUrl: url,
        artworkUrl: '',
        title: cleanName || '로컬 음원',
        channel: '로컬 파일',
        duration: '',
        side: state.addSide,
        ephemeral: true,
        addedAt: Date.now() + idx
      };
      state.records.push(rec);
      if (!first) first = rec;
    });
    if (first) {
      setCurrent(first.id);
      navigate('deck');
      toast('로컬 음원을 판으로 올렸어요.');
      playDeck();
    }
  }

  /* ============================================================
     Shelf & About
     ============================================================ */
  function columnsFor() {
    var w = window.innerWidth;
    if (w >= 1100) return 4;
    if (w >= 620) return 3;
    return 2;
  }

  function jacketHTML(rec) {
    var v = coverVars(rec.sourceId || rec.id);
    var current = state.currentId === rec.id;
    var pInfo = Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider] || { badge: 'LP' };
    var artStyle = rec.artworkUrl ? 'background-image:url(\'' + esc(rec.artworkUrl) + '\')' : '';
    return '' +
      '<article class="jacket' + (current ? ' is-current' : '') + '" data-id="' + esc(rec.id) + '">' +
        '<button type="button" class="jacket__open" data-open="' + esc(rec.id) + '">' +
          '<span class="jacket__stage">' +
            '<span class="jacket__peek" style="--c1:' + v.c1 + '" aria-hidden="true"></span>' +
            '<span class="jacket__sleeve" style="--c1:' + v.c1 + ';--c2:' + v.c2 + ';--rot:' + v.rot + 'deg;--tilt:' + v.tilt + 'deg">' +
              '<span class="jacket__art art-bg" style="' + artStyle + '"></span>' +
              '<span class="jacket__spine"></span>' +
              '<span class="jacket__badge">' + esc(pInfo.badge) + ' · ' + esc(rec.side || 'A') + '</span>' +
              '<span class="jacket__code">' + esc(v.code) + '</span>' +
            '</span>' +
          '</span>' +
          '<span class="jacket__title">' + esc(rec.title) + '</span>' +
          '<span class="jacket__meta t-mono">' + esc(metaLine(rec)) + '</span>' +
        '</button>' +
        '<button type="button" class="jacket__del" data-del="' + esc(rec.id) + '" aria-label="삭제">' +
          '<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>' +
        '</button>' +
      '</article>';
  }

  function renderShelf() {
    var list = state.records.filter(function (r) {
      if (state.shelfFilter === 'all') return true;
      return (r.side || 'A') === state.shelfFilter;
    });
    el.shelfCount.textContent = list.length + '장의 판';
    el.shelfEmpty.hidden = list.length > 0;
    el.shelfRows.innerHTML = '';

    if (list.length) {
      var cols = columnsFor();
      for (var i = 0; i < list.length; i += cols) {
        var row = list.slice(i, i + cols);
        var wrap = document.createElement('div');
        wrap.className = 'shelf-row';
        var items = document.createElement('div');
        items.className = 'shelf-row__items';
        items.style.setProperty('--cols', String(cols));
        items.innerHTML = row.map(jacketHTML).join('');
        wrap.appendChild(items);
        var plank = document.createElement('div');
        plank.className = 'shelf-row__plank';
        wrap.appendChild(plank);
        el.shelfRows.appendChild(wrap);
      }
      if (state.deleteAsk) {
        var btn = el.shelfRows.querySelector('[data-del="' + state.deleteAsk.id + '"]');
        if (btn) {
          btn.classList.add('is-confirm');
          btn.textContent = '삭제?';
        }
      }
    }
  }

  function flyToPlatter(fromRect, rec, done) {
    done = done || function () {};
    if (!fromRect || fromRect.width < 14 || reducedMotion()) { done(); return; }
    var target = el.label.getBoundingClientRect();
    if (!target.width) { done(); return; }

    var art = document.createElement('div');
    art.className = 'fly-jacket';
    var v = coverVars(rec.sourceId || rec.id);
    var bgStyle = rec.artworkUrl ? 'background-image:url(\'' + esc(rec.artworkUrl) + '\');' : '';
    art.style.cssText = 'left:' + fromRect.left + 'px;top:' + fromRect.top + 'px;width:' + fromRect.width + 'px;height:' + fromRect.height + 'px;';
    art.innerHTML = '<span class="fly-jacket__art art-bg" style="' + bgStyle + '--c1:' + v.c1 + ';--c2:' + v.c2 + ';--rot:' + v.rot + 'deg"></span>';
    document.body.appendChild(art);

    var dx = (target.left + target.width / 2) - (fromRect.left + fromRect.width / 2);
    var dy = (target.top + target.height / 2) - (fromRect.top + fromRect.height / 2);
    var scale = target.width / fromRect.width;

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        art.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ') rotate(-12deg)';
        art.style.borderRadius = '50%';
      });
    });

    var finished = false;
    var finish = function () {
      if (finished) return;
      finished = true;
      if (art.parentNode) art.parentNode.removeChild(art);
      done();
    };
    art.addEventListener('transitionend', function (e) { if (e.propertyName === 'transform') finish(); });
    setTimeout(finish, 620);
  }

  function renderAbout() {
    el.aboutCount.textContent = '현재 ' + state.records.length + '장';
    if (!state.resetAsk) {
      el.resetBtn.textContent = '컬렉션 초기화';
      el.resetBtn.classList.remove('is-confirm');
    }
  }

  var toastTimer = 0;
  function toast(msg, kind) {
    el.toastText.textContent = msg;
    el.toast.classList.toggle('is-error', kind === 'error');
    el.toast.classList.add('is-in');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('is-in'); }, 1800);
  }

  /* ============================================================
     Events (Tonearm Drag, Vinyl Scratch, Seek Rail, Shortcuts)
     ============================================================ */
  function bindEvents() {
    var onLoc = function () {
      var r = routeFromHash();
      if (r && r !== state.route) { state.route = r; renderRoute(); }
    };
    window.addEventListener('hashchange', onLoc);
    window.addEventListener('popstate', onLoc);

    el.btnAdd.addEventListener('click', function () { navigate('add'); });
    el.btnShelf.addEventListener('click', function () { navigate('shelf'); });
    el.btnPanelShelf.addEventListener('click', function () { navigate('shelf'); });
    el.btnImmersive.addEventListener('click', function () { if (currentRecord()) navigate('immersive'); });
    el.immExit.addEventListener('click', function () { navigate('deck'); });
    el.addClose.addEventListener('click', function () { navigate('deck'); });
    el.sheetScrim.addEventListener('click', function () { navigate('deck'); });

    el.btnPlay.addEventListener('click', function () {
      if (!currentRecord()) { navigate('add'); return; }
      togglePlayback();
    });
    el.railPrev.addEventListener('click', function () { stepRecord(-1); });
    el.railNext.addEventListener('click', function () { stepRecord(1); });

    // 33 / 45 RPM & Pitch & Crackle & Side Flip
    el.rpm33.addEventListener('click', function () {
      state.rpm = 33.3;
      if (engine) engine.setRate(playbackRate());
      renderDeck();
    });
    el.rpm45.addEventListener('click', function () {
      state.rpm = 45;
      if (engine) engine.setRate(playbackRate());
      renderDeck();
    });
    el.pitchRange.addEventListener('input', function () {
      state.pitch = parseFloat(el.pitchRange.value) || 0;
      if (engine) engine.setRate(playbackRate());
      renderDeck();
    });
    el.pitchRange.addEventListener('dblclick', function () {
      state.pitch = 0;
      el.pitchRange.value = '0';
      if (engine) engine.setRate(playbackRate());
      renderDeck();
    });
    el.btnCrackle.addEventListener('click', function () {
      state.crackle = !state.crackle;
      renderDeck();
      toast(state.crackle ? 'LP 크래클 질감을 켰어요.' : 'LP 크래클 질감을 껐어요.');
    });
    el.btnSideFlip.addEventListener('click', function () {
      var rec = currentRecord();
      if (!rec) return;
      var nextSide = (rec.side || 'A') === 'A' ? 'B' : 'A';
      updateRecord(rec.id, { side: nextSide });
      toast('이 판을 SIDE ' + nextSide + '로 옮겼어요.');
    });
    el.btnEmbedView.addEventListener('click', function () {
      state.embedInteractive = !state.embedInteractive;
      renderDeck();
    });
    el.btnMirror.addEventListener('click', function () {
      var rec = currentRecord();
      if (!rec) return;
      var url = prompt('이 곡의 풀트랙 재생용 YouTube 링크를 붙여넣으세요 (비우면 해제):', rec.mirrorVideoId ? 'https://youtu.be/' + rec.mirrorVideoId : '');
      if (url === null) return;
      if (!url.trim()) {
        updateRecord(rec.id, { mirrorVideoId: '' });
        mountedRecKey = '';
        syncPlayer();
        toast('YouTube 대체 소스를 해제했어요.');
        return;
      }
      var parsed = Links.parseLink(url);
      if (!parsed || parsed.provider !== 'youtube') {
        toast('유효한 YouTube 링크가 아니에요.', 'error');
        return;
      }
      updateRecord(rec.id, { mirrorVideoId: parsed.videoId });
      mountedRecKey = '';
      syncPlayer();
      playDeck();
      toast('YouTube 풀트랙 소스를 연결했어요.');
    });

    // Seekable Progress Rail
    el.railProgress.addEventListener('click', function (e) {
      if (!engine || state.liveDuration <= 0) return;
      var rect = el.railProgress.getBoundingClientRect();
      var frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      var sec = frac * state.liveDuration;
      state.liveTime = sec;
      engine.seek(sec);
      updateRail();
    });

    // Center Label Tap / Double Tap
    var lastTap = 0;
    var tapTimer = 0;
    el.labelHit.addEventListener('click', function () {
      var now = performance.now();
      if (now - lastTap < 280) {
        lastTap = 0;
        clearTimeout(tapTimer);
        if (state.route === 'immersive') navigate('deck');
        else if (currentRecord()) navigate('immersive');
        return;
      }
      lastTap = now;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(function () { togglePlayback(); }, 200);
    });

    // Vinyl Disc Scratch / Circular Drag Seeking
    var scratch = null;
    el.disc.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var rect = el.platter.getBoundingClientRect();
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      scratch = {
        id: e.pointerId,
        cx: cx, cy: cy,
        lastAng: Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI,
        deltaTotal: 0,
        moved: false
      };
      state.physics.scratching = true;
      try { el.disc.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.disc.addEventListener('pointermove', function (e) {
      if (!scratch || e.pointerId !== scratch.id) return;
      var ang = Math.atan2(e.clientY - scratch.cy, e.clientX - scratch.cx) * 180 / Math.PI;
      var diff = ang - scratch.lastAng;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      scratch.lastAng = ang;
      scratch.deltaTotal += diff;
      if (Math.abs(scratch.deltaTotal) > 6) scratch.moved = true;
      state.physics.angle = (state.physics.angle + diff) % 360;
    });
    var endScratch = function (e) {
      if (!scratch || e.pointerId !== scratch.id) return;
      state.physics.scratching = false;
      try { el.disc.releasePointerCapture(e.pointerId); } catch (err) {}
      if (scratch.moved && engine && state.liveDuration > 0) {
        var seekDelta = (scratch.deltaTotal / 360) * 6; // 1 full turn = 6 seconds scrub
        var nextSec = clamp(state.liveTime + seekDelta, 0, state.liveDuration);
        state.liveTime = nextSec;
        engine.seek(nextSec);
        updateRail();
      } else if (!scratch.moved) {
        togglePlayback();
      }
      scratch = null;
    };
    el.disc.addEventListener('pointerup', endScratch);
    el.disc.addEventListener('pointercancel', endScratch);

    // Tonearm Drag
    var armDrag = null;
    el.tonearm.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      armDrag = { id: e.pointerId, startY: e.clientY, base: state.playing ? ARM_START : ARM_REST, dy: 0, moved: false };
      el.tonearm.classList.add('is-dragging');
      try { el.tonearm.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.tonearm.addEventListener('pointermove', function (e) {
      if (!armDrag || e.pointerId !== armDrag.id) return;
      var dy = e.clientY - armDrag.startY;
      armDrag.dy = dy;
      if (Math.abs(dy) > 3) armDrag.moved = true;
      el.tonearmArm.style.setProperty('--arm-rot', clamp(armDrag.base + dy * 0.22, ARM_REST - 6, ARM_END + 4) + 'deg');
    });
    var endArmDrag = function (e) {
      if (!armDrag || e.pointerId !== armDrag.id) return;
      var dy = armDrag.dy;
      var moved = armDrag.moved;
      el.tonearm.classList.remove('is-dragging');
      try { el.tonearm.releasePointerCapture(e.pointerId); } catch (err) {}
      armDrag = null;
      if (!moved || Math.abs(dy) < 14) { togglePlayback(); return; }
      if (dy > 0) { if (!state.playing) playDeck(); else updateArmGeometry(); }
      else { if (state.playing) pauseDeck(); else updateArmGeometry(); }
    };
    el.tonearm.addEventListener('pointerup', endArmDrag);
    el.tonearm.addEventListener('pointercancel', endArmDrag);

    // Add Sheet Events
    el.linkInput.addEventListener('input', function () {
      clearTimeout(el.inputTimer);
      var val = el.linkInput.value;
      el.inputTimer = setTimeout(function () { evaluateAddInput(val); }, 110);
    });
    el.pasteBtn.addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (t) {
          el.linkInput.value = t;
          evaluateAddInput(t);
        }).catch(function () { toast('클립보드 권한을 확인해 주세요.', 'error'); });
      }
    });
    el.createBtn.addEventListener('click', createPlatesFromAdd);
    el.audioFileInput.addEventListener('change', function () {
      handleLocalFiles(el.audioFileInput.files);
      el.audioFileInput.value = '';
    });
    el.addSideSwitch.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-side]');
      if (!btn) return;
      state.addSide = btn.getAttribute('data-side');
      el.addSideSwitch.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
    });

    // Shelf Events
    el.shelfFilter.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      state.shelfFilter = btn.getAttribute('data-filter');
      el.shelfFilter.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      renderShelf();
    });
    el.shelfRows.addEventListener('click', function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        var id = del.getAttribute('data-del');
        if (state.deleteAsk && state.deleteAsk.id === id && Date.now() < state.deleteAsk.until) {
          state.deleteAsk = null;
          removeRecord(id);
        } else {
          state.deleteAsk = { id: id, until: Date.now() + 3000 };
          renderShelf();
        }
        return;
      }
      var open = e.target.closest('[data-open]');
      if (!open) return;
      var rid = open.getAttribute('data-open');
      var rec = null;
      for (var i = 0; i < state.records.length; i++) if (state.records[i].id === rid) rec = state.records[i];
      if (!rec) return;
      var rect = open.querySelector('.jacket__sleeve').getBoundingClientRect();
      setCurrent(rec.id);
      navigate('deck');
      flyToPlatter(rect, rec, function () { playDeck(); });
    });
    el.shelfRestore.addEventListener('click', function () {
      state.records = seedRecords();
      writeRecords();
      setCurrent(state.records[0].id);
      renderShelf();
      renderDeck();
      toast('기본 판 4장을 복원했어요.');
    });

    // About Backup / Reset
    el.exportBtn.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(state.records, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'inil-collection-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      toast('컬렉션 JSON을 내보냈어요.');
    });
    el.importFile.addEventListener('change', function () {
      var file = el.importFile.files && el.importFile.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var arr = JSON.parse(String(reader.result || '[]'));
          if (!Array.isArray(arr)) throw new Error('bad');
          var valid = arr.filter(function (r) { return r && r.id && r.provider && r.title; });
          state.records = valid;
          writeRecords();
          setCurrent(valid[0] ? valid[0].id : null);
          renderAbout();
          renderDeck();
          toast(valid.length + '장의 판을 가져왔어요.');
        } catch (err) {
          toast('올바른 INIL JSON 파일이 아니에요.', 'error');
        }
      };
      reader.readAsText(file);
      el.importFile.value = '';
    });
    el.resetBtn.addEventListener('click', function () {
      if (!state.resetAsk) {
        state.resetAsk = true;
        el.resetBtn.textContent = '한 번 더 누르면 초기화';
        el.resetBtn.classList.add('is-confirm');
        setTimeout(function () { state.resetAsk = false; if (state.route === 'about') renderAbout(); }, 3500);
        return;
      }
      state.resetAsk = false;
      state.records = [];
      writeRecords();
      setCurrent(null);
      renderAbout();
      renderDeck();
      toast('컬렉션을 초기화했어요.');
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = tag === 'INPUT' || tag === 'TEXTAREA';
      if (e.key === 'Escape') {
        if (state.route === 'add' || state.route === 'immersive') navigate('deck');
        return;
      }
      if (typing) return;
      if (e.key === ' ') { e.preventDefault(); togglePlayback(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepRecord(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepRecord(1); }
      else if (e.key === 'i' || e.key === 'I') {
        if (state.route === 'immersive') navigate('deck');
        else if (currentRecord()) navigate('immersive');
      }
      else if (e.key === 'a' || e.key === 'A') { navigate('add'); }
      else if (e.key === 's' || e.key === 'S') { navigate('shelf'); }
    });

    window.addEventListener('resize', function () {
      if (state.route === 'shelf') renderShelf();
    });
  }

  function cacheDom() {
    el.scrOnboarding = $('#scr-onboarding');
    el.scrDeck = $('#scr-deck');
    el.scrShelf = $('#scr-shelf');
    el.scrAbout = $('#scr-about');
    el.sheetLayer = $('#sheetLayer');
    el.sheetScrim = $('#sheetScrim');

    el.chipSide = $('#chipSide');
    el.chipRpm = $('#chipRpm');
    el.chipState = $('#chipState');
    el.chipStateText = $('#chipStateText');
    el.immChip = $('#immChip');
    el.immChipText = $('#immChipText');
    el.immExit = $('#immExit');

    el.platter = $('#platter');
    el.platterStrobe = $('#platterStrobe');
    el.disc = $('#disc');
    el.sheen = $('#sheen');
    el.grooveViz = $('#grooveViz');
    el.label = $('#label');
    el.labelPlayer = $('#labelPlayer');
    el.labelCover = $('#labelCover');
    el.labelCoverArt = $('#labelCoverArt');
    el.labelCoverTitle = $('#labelCoverTitle');
    el.labelCoverNote = $('#labelCoverNote');
    el.labelHit = $('#labelHit');
    el.tonearm = $('#tonearm');
    el.tonearmArm = $('#tonearmArm');

    el.deckProviderText = $('#deckProviderText');
    el.deckTitle = $('#deckTitle');
    el.deckMeta = $('#deckMeta');
    el.sleeveCard = $('#sleeveCard');
    el.sleeveArt = $('#sleeveArt');
    el.sleeveFoot = $('#sleeveFoot');
    el.deckNote = $('#deckNote');
    el.rpm33 = $('#rpm33');
    el.rpm45 = $('#rpm45');
    el.pitchRange = $('#pitchRange');
    el.pitchVal = $('#pitchVal');
    el.btnSideFlip = $('#btnSideFlip');
    el.sideFlipText = $('#sideFlipText');
    el.btnCrackle = $('#btnCrackle');
    el.btnEmbedView = $('#btnEmbedView');
    el.btnMirror = $('#btnMirror');
    el.btnPlay = $('#btnPlay');
    el.btnAdd = $('#btnAdd');
    el.btnShelf = $('#btnShelf');
    el.btnPanelShelf = $('#btnPanelShelf');
    el.btnImmersive = $('#btnImmersive');

    el.railPrev = $('#railPrev');
    el.railNext = $('#railNext');
    el.railProgress = $('#railProgress');
    el.railFill = $('#railFill');
    el.railTitle = $('#railTitle');
    el.railTime = $('#railTime');

    el.shelfFilter = $('#shelfFilter');
    el.shelfRows = $('#shelfRows');
    el.shelfEmpty = $('#shelfEmpty');
    el.shelfCount = $('#shelfCount');
    el.shelfRestore = $('#shelfRestore');

    el.aboutCount = $('#aboutCount');
    el.exportBtn = $('#exportBtn');
    el.importFile = $('#importFile');
    el.resetBtn = $('#resetBtn');

    el.linkInput = $('#linkInput');
    el.pasteBtn = $('#pasteBtn');
    el.audioFileInput = $('#audioFileInput');
    el.addSideSwitch = $('#addSideSwitch');
    el.addState = $('#addState');
    el.mirrorBox = $('#mirrorBox');
    el.mirrorInput = $('#mirrorInput');
    el.createBtn = $('#createBtn');
    el.addClose = $('#addClose');

    el.toast = $('#toast');
    el.toastText = $('#toastText');
  }

  function boot() {
    cacheDom();
    state.records = loadRecords();
    var saved = lsGet(LS.current) || '';
    var hasSaved = state.records.some(function (r) { return r.id === saved; });
    state.currentId = hasSaved ? saved : (state.records[0] ? state.records[0].id : null);

    var initial = routeFromHash();
    if (!initial) {
      state.route = lsGet(LS.onboarded) === '1' ? 'deck' : 'onboarding';
      try { history.replaceState(null, '', '#/' + state.route); } catch (e) { location.hash = '#/' + state.route; }
    } else {
      state.route = initial;
    }

    bindEvents();
    renderRoute();
    startPhysicsLoop();

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
