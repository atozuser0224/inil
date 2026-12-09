/**
 * INIL — VINIL-Heritage Retro Top-Loading CD Player Controller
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
    return 'cd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  };

  var LS = {
    records: 'inil.collection.v3',
    current: 'inil.current.v3',
    onboarded: 'inil.onboarded.v3'
  };
  var ROUTES = ['onboarding', 'deck', 'add', 'shelf', 'about', 'immersive'];
  var DECK_ROUTES = ['deck', 'add', 'immersive'];

  var PALETTES = [
    ['#B4462E', '#5E2417'], ['#C8A46B', '#6F5229'], ['#3F5D53', '#1E322C'],
    ['#8A5B2E', '#412912'], ['#2E4A6B', '#16283D'], ['#A8452F', '#4E2013'],
    ['#6C6A4E', '#31311F'], ['#7B3A2B', '#3A170F']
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
      tilt: (((h >> 3) % 7) - 3) * 0.35
    };
  }

  function seedRecords() {
    var now = Date.now();
    return [
      {
        id: 'seed-spotify', provider: 'spotify', kind: 'track',
        sourceId: '4cOdK2wGLETKBW3PvgPWqT',
        uri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
        canonicalUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
        embedUrl: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT?utm_source=generator&theme=0',
        artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0',
        title: 'Never Gonna Give You Up', channel: 'Rick Astley', duration: '0:29',
        addedAt: now - 3000
      },
      {
        id: 'seed-sc', provider: 'soundcloud', kind: 'track',
        sourceId: 'https://soundcloud.com/forss/flickermood',
        canonicalUrl: 'https://soundcloud.com/forss/flickermood',
        artworkUrl: '',
        title: 'Flickermood', channel: 'Forss', duration: '3:28',
        addedAt: now - 2000
      },
      {
        id: 'seed-yt', provider: 'youtube', kind: 'video',
        sourceId: '5NV6Rdv1a3I', videoId: '5NV6Rdv1a3I',
        canonicalUrl: 'https://www.youtube.com/watch?v=5NV6Rdv1a3I',
        artworkUrl: 'https://i.ytimg.com/vi/5NV6Rdv1a3I/hqdefault.jpg',
        title: 'Get Lucky', channel: 'Daft Punk', duration: '4:09',
        addedAt: now - 1000
      }
    ];
  }

  var state = {
    route: 'deck',
    records: [],
    currentId: null,
    playing: false,
    started: false,
    blockedId: null,
    liveTime: 0,
    liveDuration: 0,
    showVideoOverlay: true,
    embedInteractive: false,
    deleteAsk: null,
    resetAsk: false,
    add: { status: 'empty', parsedList: [], text: '', meta: null },
    physics: {
      angle: 0,
      velocity: 0,
      prismOffset: 10,
      pointerTilt: 0,
      scratching: false,
      lastFrame: 0
    }
  };

  var el = {};
  var engine = null;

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

  function supportsVideoSurface(rec) {
    if (!rec) return false;
    return !!(rec.mirrorVideoId || rec.provider === 'youtube' || rec.provider === 'vimeo');
  }

  function metaLine(rec) {
    var parts = [];
    var pInfo = Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider];
    if (pInfo) parts.push(rec.mirrorVideoId ? 'Spotify · YT' : pInfo.label);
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
     Deck & CD Render
     ============================================================ */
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

    el.cdDrive.classList.toggle('is-empty', !rec);
    el.cdDrive.classList.toggle('is-playing', playing);
    if (el.clampArm) el.clampArm.classList.toggle('is-locked', playing);
    if (el.ledText) el.ledText.textContent = playing ? 'PLAY' : (state.started && rec ? 'PAUSE' : 'STOP');

    var showVideo = !!(rec && !fallback && engine && engine.isReady() &&
      ((supportsVideoSurface(rec) && state.showVideoOverlay) ||
       (rec.provider === 'apple' && !rec.previewUrl)));

    el.cdDrive.classList.toggle('is-video-visible', showVideo);
    el.cdDrive.classList.toggle('is-interactive', !!(rec && state.embedInteractive));

    var stateName = playing ? 'playing' : ((state.started && rec) ? 'paused' : 'up');
    var stateText = playing ? '회전 재생 중' : ((state.started && rec) ? '일시정지' : '트레이 대기');
    setChip(stateText, stateName);

    var pInfo = rec ? Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider] : null;
    if (rec) {
      applyArtNode(el.cdArt, rec);
      el.sourceBadge.textContent = rec.mirrorVideoId ? 'SPOTIFY · YOUTUBE' : (pInfo ? pInfo.label.toUpperCase() : 'DISC');
      el.deckTitle.textContent = rec.title;
      el.deckMeta.textContent = metaLine(rec);
      el.railTitle.textContent = rec.title;
      el.sleeveCard.hidden = false;
      applyArtNode(el.sleeveArt, rec);
      el.sleeveFoot.textContent = rec.channel || (pInfo ? pInfo.label : '');
    } else {
      el.sourceBadge.textContent = 'NONE';
      el.deckTitle.textContent = '올려진 CD가 없어요';
      el.deckMeta.textContent = '링크를 추가하면 CD가 트레이 위에 올라갑니다.';
      el.railTitle.textContent = '올려진 CD가 없어요';
      el.sleeveCard.hidden = true;
    }

    el.btnViewMode.hidden = !(rec && (supportsVideoSurface(rec) || rec.provider === 'spotify' || rec.provider === 'soundcloud'));
    if (!el.btnViewMode.hidden) {
      if (supportsVideoSurface(rec)) {
        el.btnViewMode.textContent = state.showVideoOverlay ? 'CD 커버 보기' : '영상 보기';
      } else {
        el.btnViewMode.textContent = state.embedInteractive ? 'CD 커버 보기' : '위젯 열기';
      }
    }

    el.btnMirror.hidden = !(rec && (rec.provider === 'spotify' || rec.provider === 'apple'));
    if (!el.btnMirror.hidden) {
      el.btnMirror.textContent = rec.mirrorVideoId ? 'YouTube 변경' : 'YouTube 연결';
    }

    el.deckNote.classList.toggle('is-error', fallback);
    if (!rec) {
      el.deckNote.textContent = '오른쪽 위 + 버튼을 눌러 첫 CD를 만들어보세요.';
    } else if (fallback) {
      el.deckNote.textContent = '이 링크는 임베드 재생이 제한되었어요. 다른 링크나 YouTube 연결을 사용해보세요.';
    } else if (playing) {
      el.deckNote.textContent = '클램프 암을 올리거나 CD를 탭하면 멈춥니다.';
    } else {
      el.deckNote.textContent = 'CD를 누르거나 재생 버튼을 누르면 클램프가 닫히며 회전합니다.';
    }

    el.btnPlay.textContent = !rec ? 'CD 만들기' : (fallback ? '다시 시도' : (playing ? '일시정지' : '재생'));
    el.railPrev.disabled = state.records.length <= 1;
    el.railNext.disabled = state.records.length <= 1;
    el.btnImmersive.disabled = !rec;

    updateRail();
  }

  function updateRail() {
    var rec = currentRecord();
    var d = state.liveDuration > 0 ? state.liveDuration : 0;
    var t = state.liveTime > 0 ? state.liveTime : 0;
    if (d > 0) {
      el.railTime.textContent = fmtTime(t) + ' / ' + fmtTime(d);
      var pct = clamp((t / d) * 100, 0, 100);
      el.railFill.style.width = pct + '%';
      el.railProgress.setAttribute('aria-valuenow', String(Math.round(pct)));
      if (el.laserHead) el.laserHead.style.left = (10 + (pct / 100) * 68).toFixed(1) + '%';
    } else {
      el.railTime.textContent = '0:00 / ' + (rec && rec.duration ? rec.duration : '--:--');
      el.railFill.style.width = '0%';
      if (el.laserHead) el.laserHead.style.left = '10%';
    }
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
      onFallback: function () {
        var rec = currentRecord();
        state.blockedId = rec ? rec.id : null;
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
    if (!engine) initEngine();
    engine.mount(el.labelPlayer, rec, {
      wantPlay: state.playing,
      rate: 1,
      volume: 92
    });
    renderDeck();
  }

  function playDeck() {
    var rec = currentRecord();
    if (!rec) { navigate('add'); return; }
    if (state.blockedId === rec.id) {
      state.blockedId = null;
      mountedRecKey = '';
    }
    FX.playStylusDrop();
    state.playing = true;
    state.started = true;
    syncPlayer();
    if (engine) engine.play();
    renderDeck();
  }

  function pauseDeck() {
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
    state.showVideoOverlay = true;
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
    toast('CD를 선반에서 뺐어요.');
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
     CD Spin Inertia & Optical Prism Physics
     ============================================================ */
  function startPhysicsLoop() {
    function tick(now) {
      var dt = state.physics.lastFrame ? Math.min(0.05, (now - state.physics.lastFrame) / 1000) : 0.016;
      state.physics.lastFrame = now;

      if (!state.physics.scratching) {
        var targetVel = state.playing ? 260 : 0; // brisk authentic optical CD spin
        var tau = state.playing ? 0.36 : 0.85;
        var alpha = 1 - Math.exp(-dt / tau);
        state.physics.velocity += (targetVel - state.physics.velocity) * alpha;
        if (!state.playing && Math.abs(state.physics.velocity) < 0.4) state.physics.velocity = 0;
        state.physics.angle = (state.physics.angle + state.physics.velocity * dt) % 360;
        state.physics.prismOffset = (state.physics.prismOffset - state.physics.velocity * 0.16 * dt) % 360;
      }

      if (el.cdDisc) el.cdDisc.style.transform = 'rotate(' + state.physics.angle.toFixed(2) + 'deg)';
      if (el.cdPrism) el.cdPrism.style.transform = 'rotate(' + (state.physics.prismOffset + state.physics.pointerTilt).toFixed(2) + 'deg)';
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* ============================================================
     Add Sheet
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
      renderAdd();
      return;
    }

    var list = Links.parseMany(text);
    if (!list.length) {
      state.add.status = 'error';
      state.add.parsedList = [];
      state.add.meta = null;
      renderAdd();
      return;
    }

    state.add.parsedList = list;
    state.add.status = 'loading';
    state.add.meta = null;
    renderAdd();

    if (list.length === 1) {
      Links.fetchMetadata(list[0]).then(function (meta) {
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
      html = '<p class="t-body" style="font-size:12.5px;color:var(--text-dim)">YouTube, Spotify, SoundCloud, Apple Music, Vimeo, .mp3 주소를 지원합니다.</p>';
    } else if (st.status === 'loading') {
      html = '<p class="t-mono" style="color:var(--brass)">앨범 커버와 곡 정보를 가져오는 중…</p>';
    } else if (st.status === 'error') {
      html = '<div class="add-error"><svg class="icon" aria-hidden="true"><use href="#i-alert"/></svg><span>인식할 수 있는 음악 링크가 아니에요.</span></div>';
    } else if (st.status === 'preview') {
      if (st.parsedList.length > 1) {
        html = '<div class="add-preview"><div class="add-preview__text">' +
          '<span class="add-preview__title">' + st.parsedList.length + '장의 CD를 한 번에 만듭니다</span>' +
          '<span class="add-preview__meta">추가 후 첫 번째 CD가 트레이에 올라갑니다.</span></div></div>';
      } else {
        var p = st.parsedList[0];
        var m = st.meta || {};
        var pInfo = Links.PROVIDERS[p.provider];
        var v = coverVars(p.sourceId);
        var artStyle = m.artworkUrl
          ? 'background-image:url(\'' + esc(m.artworkUrl) + '\')'
          : 'background:linear-gradient(135deg,' + v.c1 + ',' + v.c2 + ')';
        html =
          '<div class="add-preview">' +
            '<div class="mini-cd" style="' + artStyle + '" aria-hidden="true"></div>' +
            '<div class="add-preview__text">' +
              '<span class="t-mono" style="font-size:10.5px;color:var(--brass)">' + esc(pInfo.label) + '</span>' +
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
    state.add = { status: 'empty', parsedList: [], text: '', meta: null };
    el.linkInput.value = '';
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
        artworkUrl: meta.artworkUrl || parsed.artworkUrl || '',
        title: meta.title || parsed.defaultTitle,
        channel: meta.channel || parsed.defaultChannel,
        duration: meta.durationSec ? fmtTime(meta.durationSec) : '',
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
    var mini = el.addState.querySelector('.mini-cd');
    var rect = mini ? mini.getBoundingClientRect() : null;
    setCurrent(firstRec.id);
    navigate('deck');
    toast(created.length > 1 ? created.length + '장의 CD를 선반에 올렸어요.' : 'CD를 트레이에 올렸어요.');
    flyToPlatter(rect, firstRec, function () { playDeck(); });
  }

  function handleLocalFiles(files) {
    if (!files || !files.length) return;
    var first = null;
    Array.prototype.forEach.call(files, function (file, idx) {
      var url = URL.createObjectURL(file);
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
        ephemeral: true,
        addedAt: Date.now() + idx
      };
      state.records.push(rec);
      if (!first) first = rec;
    });
    if (first) {
      setCurrent(first.id);
      navigate('deck');
      toast('로컬 음원 CD를 올렸어요.');
      playDeck();
    }
  }

  /* ============================================================
     Shelf (Wooden Plank Rows)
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
    var pInfo = Links.PROVIDERS[rec.mirrorVideoId ? 'youtube' : rec.provider] || { badge: 'CD' };
    var artStyle = rec.artworkUrl ? 'background-image:url(\'' + esc(rec.artworkUrl) + '\')' : '';
    return '' +
      '<article class="jacket' + (current ? ' is-current' : '') + '" data-id="' + esc(rec.id) + '">' +
        '<button type="button" class="jacket__open" data-open="' + esc(rec.id) + '">' +
          '<span class="jacket__stage">' +
            '<span class="jacket__peek" aria-hidden="true"></span>' +
            '<span class="jacket__sleeve" style="--c1:' + v.c1 + ';--c2:' + v.c2 + ';--rot:' + v.rot + 'deg;--tilt:' + v.tilt + 'deg">' +
              '<span class="jacket__art art-bg" style="' + artStyle + '"></span>' +
              '<span class="jacket__spine"></span>' +
              '<span class="jacket__badge">' + esc(pInfo.badge) + '</span>' +
            '</span>' +
          '</span>' +
          '<span class="jacket__title">' + esc(rec.title) + '</span>' +
          '<span class="jacket__meta">' + esc(metaLine(rec)) + '</span>' +
        '</button>' +
        '<button type="button" class="jacket__del" data-del="' + esc(rec.id) + '" aria-label="삭제">' +
          '<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>' +
        '</button>' +
      '</article>';
  }

  function renderShelf() {
    var recs = state.records;
    el.shelfCount.textContent = recs.length + '장의 CD';
    el.shelfEmpty.hidden = recs.length > 0;
    el.shelfRows.innerHTML = '';

    if (recs.length) {
      var cols = columnsFor();
      for (var i = 0; i < recs.length; i += cols) {
        var row = recs.slice(i, i + cols);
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
    var target = el.cdDisc.getBoundingClientRect();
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
        art.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ') rotate(24deg)';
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
    setTimeout(finish, 580);
  }

  function renderAbout() {
    el.aboutCount.textContent = '현재 ' + state.records.length + '장';
    if (!state.resetAsk) {
      el.resetBtn.textContent = '보관함 초기화';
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
     Events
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

    el.btnPlay.addEventListener('click', togglePlayback);
    el.clampArm.addEventListener('click', togglePlayback);
    el.railPrev.addEventListener('click', function () { stepRecord(-1); });
    el.railNext.addEventListener('click', function () { stepRecord(1); });

    el.btnViewMode.addEventListener('click', function () {
      var rec = currentRecord();
      if (!rec) return;
      if (supportsVideoSurface(rec)) {
        state.showVideoOverlay = !state.showVideoOverlay;
      } else {
        state.embedInteractive = !state.embedInteractive;
      }
      renderDeck();
    });

    el.btnMirror.addEventListener('click', function () {
      var rec = currentRecord();
      if (!rec) return;
      var url = prompt('풀트랙 재생용 YouTube 링크를 붙여넣으세요 (비우면 해제):', rec.mirrorVideoId ? 'https://youtu.be/' + rec.mirrorVideoId : '');
      if (url === null) return;
      if (!url.trim()) {
        updateRecord(rec.id, { mirrorVideoId: '' });
        mountedRecKey = '';
        syncPlayer();
        toast('YouTube 연결을 해제했어요.');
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
      toast('YouTube 풀트랙으로 연결했어요.');
    });

    el.railProgress.addEventListener('click', function (e) {
      if (!engine || state.liveDuration <= 0) return;
      var rect = el.railProgress.getBoundingClientRect();
      var frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      var sec = frac * state.liveDuration;
      state.liveTime = sec;
      engine.seek(sec);
      updateRail();
    });

    el.cdDrive.addEventListener('pointermove', function (e) {
      var rect = el.cdDrive.getBoundingClientRect();
      var dx = (e.clientX - (rect.left + rect.width / 2)) / rect.width;
      state.physics.pointerTilt = dx * 28;
    });

    // CD Tap / Double-tap / Circular Scratch Scrubbing
    var scratch = null;
    var lastTap = 0;
    var tapTimer = 0;
    el.cdHit.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var rect = el.cdDisc.getBoundingClientRect();
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      scratch = {
        id: e.pointerId, cx: cx, cy: cy,
        lastAng: Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI,
        deltaTotal: 0, moved: false
      };
      state.physics.scratching = true;
      try { el.cdHit.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.cdHit.addEventListener('pointermove', function (e) {
      if (!scratch || e.pointerId !== scratch.id) return;
      var ang = Math.atan2(e.clientY - scratch.cy, e.clientX - scratch.cx) * 180 / Math.PI;
      var diff = ang - scratch.lastAng;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      scratch.lastAng = ang;
      scratch.deltaTotal += diff;
      if (Math.abs(scratch.deltaTotal) > 7) scratch.moved = true;
      state.physics.angle = (state.physics.angle + diff) % 360;
    });
    var endScratch = function (e) {
      if (!scratch || e.pointerId !== scratch.id) return;
      state.physics.scratching = false;
      try { el.cdHit.releasePointerCapture(e.pointerId); } catch (err) {}
      if (scratch.moved) {
        if (engine && state.liveDuration > 0) {
          var nextSec = clamp(state.liveTime + (scratch.deltaTotal / 360) * 8, 0, state.liveDuration);
          state.liveTime = nextSec;
          engine.seek(nextSec);
          updateRail();
        }
      } else {
        var now = performance.now();
        if (now - lastTap < 270) {
          lastTap = 0;
          clearTimeout(tapTimer);
          if (state.route === 'immersive') navigate('deck');
          else if (currentRecord()) navigate('immersive');
        } else {
          lastTap = now;
          clearTimeout(tapTimer);
          tapTimer = setTimeout(function () { togglePlayback(); }, 190);
        }
      }
      scratch = null;
    };
    el.cdHit.addEventListener('pointerup', endScratch);
    el.cdHit.addEventListener('pointercancel', endScratch);

    // Add Sheet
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

    // Shelf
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
      toast('기본 CD 3장을 복원했어요.');
    });

    // About Backup / Reset
    el.exportBtn.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(state.records, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'inil-cds-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      toast('보관함 JSON을 내보냈어요.');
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
          toast(valid.length + '장의 CD를 가져왔어요.');
        } catch (err) {
          toast('올바른 JSON 파일이 아니에요.', 'error');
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
      toast('보관함을 초기화했어요.');
    });

    // Keyboard Shortcuts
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

    var lastCols = columnsFor();
    window.addEventListener('resize', function () {
      var cols = columnsFor();
      if (cols !== lastCols) {
        lastCols = cols;
        if (state.route === 'shelf') renderShelf();
      }
    });
  }

  function cacheDom() {
    el.scrOnboarding = $('#scr-onboarding');
    el.scrDeck = $('#scr-deck');
    el.scrShelf = $('#scr-shelf');
    el.scrAbout = $('#scr-about');
    el.sheetLayer = $('#sheetLayer');
    el.sheetScrim = $('#sheetScrim');

    el.chipState = $('#chipState');
    el.chipStateText = $('#chipStateText');
    el.immChip = $('#immChip');
    el.immChipText = $('#immChipText');
    el.immExit = $('#immExit');

    el.cdDrive = $('#cdDrive');
    el.cdDisc = $('#cdDisc');
    el.cdArt = $('#cdArt');
    el.cdPrism = $('#cdPrism');
    el.labelPlayer = $('#labelPlayer');
    el.cdHit = $('#cdHit');
    el.laserHead = $('#laserHead');
    el.clampArm = $('#clampArm');
    el.ledText = $('#ledText');

    el.sourceBadge = $('#sourceBadge');
    el.btnViewMode = $('#btnViewMode');
    el.btnMirror = $('#btnMirror');
    el.deckTitle = $('#deckTitle');
    el.deckMeta = $('#deckMeta');
    el.sleeveCard = $('#sleeveCard');
    el.sleeveArt = $('#sleeveArt');
    el.sleeveFoot = $('#sleeveFoot');
    el.deckNote = $('#deckNote');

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
    el.addState = $('#addState');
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
