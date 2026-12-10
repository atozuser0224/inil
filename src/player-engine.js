/**
 * INIL — Unified Multi-Provider Playback Engine
 * Bridges YouTube, Spotify Embed IFrame API, SoundCloud Widget API, Vimeo Player SDK,
 * Apple Music (Preview Audio / Embed), and Direct HTML5 Audio into one turntable interface.
 */
(function (global) {
  'use strict';

  var ytPromise = null;
  var scPromise = null;
  var spPromise = null;
  var vmPromise = null;

  function loadScriptOnce(id, src) {
    return new Promise(function (resolve, reject) {
      var existing = document.getElementById(id);
      if (existing) { resolve(); return; }
      var tag = document.createElement('script');
      tag.id = id;
      tag.src = src;
      tag.async = true;
      tag.onload = function () { resolve(); };
      tag.onerror = function () { reject(new Error('script-load-failed')); };
      document.head.appendChild(tag);
    });
  }

  function loadYouTubeApi() {
    if (global.YT && global.YT.Player) return Promise.resolve();
    if (ytPromise) return ytPromise;
    if (navigator.onLine === false) return Promise.reject({ code: 'offline' });

    ytPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var done = function (err) {
        if (settled) return;
        settled = true;
        if (err) { ytPromise = null; reject(err); }
        else resolve();
      };
      var prev = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = function () {
        if (typeof prev === 'function') { try { prev(); } catch (e) {} }
        done();
      };
      var tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = function () { done({ code: 'api' }); };
      document.head.appendChild(tag);
      setTimeout(function () {
        if (global.YT && global.YT.Player) done();
        else done({ code: 'timeout-api' });
      }, 9000);
    });
    return ytPromise;
  }

  function loadSpotifyApi() {
    if (global.__inilSpotifyApi) return Promise.resolve(global.__inilSpotifyApi);
    if (spPromise) return spPromise;
    if (navigator.onLine === false) return Promise.reject({ code: 'offline' });

    spPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var done = function (err, api) {
        if (settled) return;
        settled = true;
        if (err) { spPromise = null; reject(err); }
        else resolve(api);
      };
      var prev = global.onSpotifyIframeApiReady;
      global.onSpotifyIframeApiReady = function (IFrameAPI) {
        global.__inilSpotifyApi = IFrameAPI;
        if (typeof prev === 'function') { try { prev(IFrameAPI); } catch (e) {} }
        done(null, IFrameAPI);
      };
      loadScriptOnce('inil-sp-api', 'https://open.spotify.com/embed/iframe-api/v1').catch(function () {
        done({ code: 'api' });
      });
      setTimeout(function () {
        if (global.__inilSpotifyApi) done(null, global.__inilSpotifyApi);
        else done({ code: 'timeout-api' });
      }, 9500);
    });
    return spPromise;
  }

  function loadSoundCloudApi() {
    if (global.SC && global.SC.Widget) return Promise.resolve(global.SC);
    if (scPromise) return scPromise;
    if (navigator.onLine === false) return Promise.reject({ code: 'offline' });
    scPromise = loadScriptOnce('inil-sc-api', 'https://w.soundcloud.com/player/api.js').then(function () {
      if (global.SC && global.SC.Widget) return global.SC;
      throw { code: 'api' };
    }).catch(function (err) {
      scPromise = null;
      throw err;
    });
    return scPromise;
  }

  function loadVimeoApi() {
    if (global.Vimeo && global.Vimeo.Player) return Promise.resolve(global.Vimeo);
    if (vmPromise) return vmPromise;
    if (navigator.onLine === false) return Promise.reject({ code: 'offline' });
    vmPromise = loadScriptOnce('inil-vm-api', 'https://player.vimeo.com/api/player.js').then(function () {
      if (global.Vimeo && global.Vimeo.Player) return global.Vimeo;
      throw { code: 'api' };
    }).catch(function (err) {
      vmPromise = null;
      throw err;
    });
    return vmPromise;
  }

  function isNativeShell() {
    var forced = null;
    try { forced = new URLSearchParams(location.search).get('shell'); } catch (e) {}
    if (forced === 'native') return true;
    if (forced === 'web') return false;
    return !!(
      global.Capacitor ||
      location.protocol === 'capacitor:' ||
      (location.protocol === 'https:' && /^(vinil\.local|inil\.local|localhost)$/.test(location.hostname))
    );
  }

  function createEngine(callbacks) {
    var cb = callbacks || {};
    var active = null;
    var mountEl = null;
    var timer = 0;
    var watchdog = 0;
    var sessionToken = 0;

    function clearTimers() {
      clearInterval(timer);
      clearTimeout(watchdog);
      timer = 0;
      watchdog = 0;
    }

    function destroy() {
      sessionToken++;
      clearTimers();
      if (active && active.destroy) {
        try { active.destroy(); } catch (e) {}
      }
      active = null;
      if (mountEl) mountEl.innerHTML = '';
    }

    function armWatchdog(token, ms) {
      clearTimeout(watchdog);
      watchdog = setTimeout(function () {
        if (token !== sessionToken || !active) return;
        if (active.startedOnce) return;
        if (cb.onFallback) cb.onFallback('timeout');
      }, ms || 8000);
    }

    function mount(container, rec, opts) {
      destroy();
      mountEl = container;
      if (!rec || !mountEl) return;

      var token = sessionToken;
      var effectiveProvider = rec.mirrorVideoId ? 'youtube' : rec.provider;
      var effectiveVideoId = rec.mirrorVideoId || rec.videoId || rec.sourceId;
      var wantPlay = !!(opts && opts.wantPlay);
      var playbackRate = (opts && opts.rate) || 1;
      var volume = (opts && typeof opts.volume === 'number') ? opts.volume : 90;

      /* ---- 1. YOUTUBE (or mirrored YouTube) ---- */
      if (effectiveProvider === 'youtube') {
        mountEl.innerHTML = '<div id="ytMount"></div>';
        if (isNativeShell()) {
          mountEl.innerHTML =
            '<iframe id="ytFrame" title="YouTube Player" ' +
            'allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen ' +
            'referrerpolicy="strict-origin-when-cross-origin" ' +
            'src="./youtube.html?v=' + encodeURIComponent(effectiveVideoId) + '&amp;enablejsapi=1"></iframe>';
          var frame = mountEl.querySelector('#ytFrame');
          var post = function (fn, args) {
            if (frame && frame.contentWindow) {
              try { frame.contentWindow.postMessage({ vinilCommand: fn, args: args || [] }, '*'); } catch (e) {}
            }
          };
          var onMsg = function (e) {
            if (token !== sessionToken) return;
            var d = e.data;
            if (!d || typeof d !== 'object') return;
            if (d.vinilReady) {
              active.ready = true;
              if (cb.onReady) cb.onReady({ duration: d.duration || 0, title: d.title || '' });
              if (active.wantPlay) post('play');
            } else if (d.vinilError) {
              if (cb.onFallback) cb.onFallback(String(d.vinilError));
            } else if (typeof d.vinilState === 'number') {
              if (d.vinilState === 1) {
                active.startedOnce = true;
                clearTimeout(watchdog);
                if (cb.onState) cb.onState('playing');
              } else if (d.vinilState === 2) {
                if (cb.onState) cb.onState('paused');
              } else if (d.vinilState === 0) {
                if (cb.onState) cb.onState('ended');
              }
            } else if (typeof d.vinilTime === 'number') {
              if (cb.onProgress) cb.onProgress(d.vinilTime, d.duration || 0);
            }
          };
          global.addEventListener('message', onMsg);
          active = {
            provider: 'youtube',
            ready: false,
            wantPlay: wantPlay,
            startedOnce: false,
            play: function () { this.wantPlay = true; post('play'); armWatchdog(token, 7500); },
            pause: function () { this.wantPlay = false; clearTimeout(watchdog); post('pause'); },
            seek: function (sec) { post('seek', [sec]); },
            setRate: function (r) { post('rate', [r]); },
            setVolume: function (v) { post('volume', [v]); },
            destroy: function () { global.removeEventListener('message', onMsg); }
          };
          return;
        }

        loadYouTubeApi().then(function () {
          if (token !== sessionToken) return;
          var target = mountEl.querySelector('#ytMount');
          if (!target) return;
          var playerVars = {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            controls: 1,
            fs: 0,
            disablekb: 1,
            iv_load_policy: 3
          };
          if (location.protocol === 'https:') playerVars.origin = location.origin;
          var player = new global.YT.Player(target, {
            videoId: effectiveVideoId,
            playerVars: playerVars,
            events: {
              onReady: function (ev) {
                if (token !== sessionToken) return;
                active.ready = true;
                try {
                  var f = ev.target.getIframe && ev.target.getIframe();
                  if (f) {
                    f.setAttribute('title', 'YouTube Player');
                    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                  }
                  if (ev.target.setVolume) ev.target.setVolume(volume);
                  if (ev.target.setPlaybackRate) ev.target.setPlaybackRate(playbackRate);
                } catch (e) {}
                var meta = {};
                try {
                  var vd = ev.target.getVideoData ? ev.target.getVideoData() : null;
                  meta.duration = ev.target.getDuration ? ev.target.getDuration() : 0;
                  if (vd && vd.title) meta.title = vd.title;
                  if (vd && vd.author) meta.channel = vd.author;
                } catch (e) {}
                if (cb.onReady) cb.onReady(meta);
                timer = setInterval(function () {
                  if (token !== sessionToken) return;
                  try {
                    var t = ev.target.getCurrentTime() || 0;
                    var d = ev.target.getDuration() || 0;
                    if (cb.onProgress) cb.onProgress(t, d);
                  } catch (e) {}
                }, 400);
                if (active.wantPlay) active.play();
              },
              onStateChange: function (ev) {
                if (token !== sessionToken) return;
                if (ev.data === 1) {
                  active.startedOnce = true;
                  clearTimeout(watchdog);
                  if (cb.onState) cb.onState('playing');
                } else if (ev.data === 2) {
                  if (cb.onState) cb.onState('paused');
                } else if (ev.data === 0) {
                  if (cb.onState) cb.onState('ended');
                }
              },
              onError: function (ev) {
                if (token !== sessionToken) return;
                if (cb.onFallback) cb.onFallback(String((ev && ev.data) || 'default'));
              }
            }
          });
          active = {
            provider: 'youtube',
            ready: false,
            wantPlay: wantPlay,
            startedOnce: false,
            play: function () {
              this.wantPlay = true;
              if (!this.ready) return;
              try {
                player.playVideo();
                armWatchdog(token, 7500);
              } catch (e) { if (cb.onFallback) cb.onFallback('api'); }
            },
            pause: function () {
              this.wantPlay = false;
              clearTimeout(watchdog);
              try { if (player.pauseVideo) player.pauseVideo(); } catch (e) {}
            },
            seek: function (sec) { try { if (player.seekTo) player.seekTo(sec, true); } catch (e) {} },
            setRate: function (r) { try { if (player.setPlaybackRate) player.setPlaybackRate(r); } catch (e) {} },
            setVolume: function (v) { try { if (player.setVolume) player.setVolume(v); } catch (e) {} },
            destroy: function () { try { player.destroy(); } catch (e) {} }
          };
        }).catch(function (err) {
          if (token !== sessionToken) return;
          if (cb.onFallback) cb.onFallback(err && err.code === 'offline' ? 'offline' : 'api');
        });
        return;
      }

      /* ---- 2. SPOTIFY EMBED IFRAME API ---- */
      if (effectiveProvider === 'spotify') {
        mountEl.innerHTML = '<div id="spMount" class="embed-mount embed-mount--spotify"></div>';
        var ctrlRef = null;
        var spPaused = true;
        var spEndFired = false;
        var lastSpPos = 0;
        active = {
          provider: 'spotify',
          ready: false,
          wantPlay: wantPlay,
          startedOnce: false,
          play: function () {
            this.wantPlay = true;
            if (!ctrlRef) return;
            try {
              if (spEndFired) {
                spEndFired = false;
                ctrlRef.seek(0);
              }
              if (spPaused) ctrlRef.togglePlay();
              else ctrlRef.play();
            } catch (e) {}
          },
          pause: function () {
            this.wantPlay = false;
            if (!ctrlRef) return;
            try {
              if (!spPaused) ctrlRef.togglePlay();
              else ctrlRef.pause();
            } catch (e) {}
          },
          seek: function (sec) {
            if (!ctrlRef) return;
            spEndFired = false;
            try { ctrlRef.seek(Math.floor(sec)); } catch (e) {}
          },
          setRate: function () {},
          setVolume: function () {},
          destroy: function () {
            if (ctrlRef && ctrlRef.destroy) { try { ctrlRef.destroy(); } catch (e) {} }
            ctrlRef = null;
          }
        };

        loadSpotifyApi().then(function (IFrameAPI) {
          if (token !== sessionToken) return;
          var spMount = mountEl.querySelector('#spMount');
          if (!spMount) return;
          IFrameAPI.createController(spMount, {
            uri: rec.uri || ('spotify:' + (rec.kind || 'track') + ':' + rec.sourceId),
            width: '100%',
            height: '152'
          }, function (EmbedController) {
            if (token !== sessionToken) {
              try { EmbedController.destroy(); } catch (e) {}
              return;
            }
            ctrlRef = EmbedController;
            active.ready = true;
            EmbedController.addListener('playback_update', function (e) {
              if (token !== sessionToken) return;
              var d = (e && e.data) || {};
              spPaused = !!d.isPaused;
              var pos = typeof d.position === 'number' ? d.position : 0;
              var dur = typeof d.duration === 'number' ? d.duration : 0;
              if (!spPaused) {
                spEndFired = false;
                active.startedOnce = true;
                if (cb.onState) cb.onState('playing');
              } else if (active.startedOnce) {
                var nearEnd = dur > 1000 && (pos >= dur - 600 || (lastSpPos >= dur - 2000 && pos <= 500));
                if (nearEnd && !spEndFired) {
                  spEndFired = true;
                  if (cb.onState) cb.onState('ended');
                } else if (!spEndFired) {
                  if (cb.onState) cb.onState('paused');
                }
              }
              lastSpPos = pos;
              if (typeof d.position === 'number' && typeof d.duration === 'number') {
                if (cb.onProgress) cb.onProgress(pos / 1000, dur / 1000);
              }
            });
            if (cb.onReady) cb.onReady({ duration: 0 });
            if (active.wantPlay) active.play();
          });
        }).catch(function (err) {
          if (token !== sessionToken) return;
          if (cb.onFallback) cb.onFallback(err && err.code === 'offline' ? 'offline' : 'api');
        });
        return;
      }

      /* ---- 3. SOUNDCLOUD WIDGET API ---- */
      if (effectiveProvider === 'soundcloud') {
        var scSrc = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(rec.canonicalUrl) +
          '&color=%23C9A461&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=true';
        mountEl.innerHTML = '<iframe id="scFrame" class="embed-mount" title="SoundCloud Player" allow="autoplay; encrypted-media" src="' + scSrc + '"></iframe>';
        var scFrame = mountEl.querySelector('#scFrame');
        var widget = null;
        var scDuration = 0;

        active = {
          provider: 'soundcloud',
          ready: false,
          wantPlay: wantPlay,
          startedOnce: false,
          play: function () {
            this.wantPlay = true;
            if (widget && this.ready) widget.play();
          },
          pause: function () {
            this.wantPlay = false;
            if (widget && this.ready) widget.pause();
          },
          seek: function (sec) {
            if (widget && this.ready) widget.seekTo(sec * 1000);
          },
          setRate: function () {},
          setVolume: function (v) { if (widget && this.ready) widget.setVolume(v); },
          destroy: function () { widget = null; }
        };

        loadSoundCloudApi().then(function (SC) {
          if (token !== sessionToken) return;
          widget = SC.Widget(scFrame);
          widget.bind(SC.Widget.Events.READY, function () {
            if (token !== sessionToken) return;
            active.ready = true;
            widget.setVolume(volume);
            widget.getDuration(function (ms) {
              if (token !== sessionToken) return;
              scDuration = (ms || 0) / 1000;
              if (cb.onReady) cb.onReady({ duration: scDuration });
            });
            widget.getCurrentSound(function (snd) {
              if (token !== sessionToken || !snd) return;
              if (cb.onMeta) {
                cb.onMeta({
                  title: snd.title || '',
                  channel: (snd.user && snd.user.username) || '',
                  artworkUrl: snd.artwork_url ? snd.artwork_url.replace('-large.', '-t500x500.') : ''
                });
              }
            });
            if (active.wantPlay) widget.play();
          });
          widget.bind(SC.Widget.Events.PLAY, function () {
            if (token !== sessionToken) return;
            active.startedOnce = true;
            if (cb.onState) cb.onState('playing');
          });
          widget.bind(SC.Widget.Events.PAUSE, function () {
            if (token !== sessionToken) return;
            if (cb.onState) cb.onState('paused');
          });
          widget.bind(SC.Widget.Events.FINISH, function () {
            if (token !== sessionToken) return;
            if (cb.onState) cb.onState('ended');
          });
          widget.bind(SC.Widget.Events.PLAY_PROGRESS, function (ev) {
            if (token !== sessionToken || !ev) return;
            if (cb.onProgress) cb.onProgress((ev.currentPosition || 0) / 1000, scDuration);
          });
          widget.bind(SC.Widget.Events.ERROR, function () {
            if (token !== sessionToken) return;
            if (cb.onFallback) cb.onFallback('default');
          });
        }).catch(function (err) {
          if (token !== sessionToken) return;
          if (cb.onFallback) cb.onFallback(err && err.code === 'offline' ? 'offline' : 'api');
        });
        return;
      }

      /* ---- 4. VIMEO PLAYER SDK ---- */
      if (effectiveProvider === 'vimeo') {
        mountEl.innerHTML = '<div id="vmMount" class="embed-mount"></div>';
        var vPlayer = null;
        active = {
          provider: 'vimeo',
          ready: false,
          wantPlay: wantPlay,
          startedOnce: false,
          play: function () { this.wantPlay = true; if (vPlayer) vPlayer.play().catch(function () {}); },
          pause: function () { this.wantPlay = false; if (vPlayer) vPlayer.pause().catch(function () {}); },
          seek: function (sec) { if (vPlayer) vPlayer.setCurrentTime(sec).catch(function () {}); },
          setRate: function (r) { if (vPlayer && vPlayer.setPlaybackRate) vPlayer.setPlaybackRate(r).catch(function () {}); },
          setVolume: function (v) { if (vPlayer) vPlayer.setVolume(v / 100).catch(function () {}); },
          destroy: function () { if (vPlayer) { try { vPlayer.destroy(); } catch (e) {} } }
        };
        loadVimeoApi().then(function (Vimeo) {
          if (token !== sessionToken) return;
          vPlayer = new Vimeo.Player(mountEl.querySelector('#vmMount'), {
            id: rec.sourceId,
            controls: false,
            responsive: true
          });
          vPlayer.ready().then(function () {
            if (token !== sessionToken) return;
            active.ready = true;
            vPlayer.setVolume(volume / 100).catch(function () {});
            vPlayer.getDuration().then(function (d) {
              if (token !== sessionToken) return;
              if (cb.onReady) cb.onReady({ duration: d || 0 });
            }).catch(function () {
              if (cb.onReady) cb.onReady({ duration: 0 });
            });
            if (active.wantPlay) active.play();
          });
          vPlayer.on('play', function () {
            if (token !== sessionToken) return;
            active.startedOnce = true;
            if (cb.onState) cb.onState('playing');
          });
          vPlayer.on('pause', function () {
            if (token !== sessionToken) return;
            if (cb.onState) cb.onState('paused');
          });
          vPlayer.on('ended', function () {
            if (token !== sessionToken) return;
            if (cb.onState) cb.onState('ended');
          });
          vPlayer.on('timeupdate', function (d) {
            if (token !== sessionToken || !d) return;
            if (cb.onProgress) cb.onProgress(d.seconds || 0, d.duration || 0);
          });
          vPlayer.on('error', function () {
            if (token !== sessionToken) return;
            if (cb.onFallback) cb.onFallback('default');
          });
        }).catch(function () {
          if (token !== sessionToken) return;
          if (cb.onFallback) cb.onFallback('api');
        });
        return;
      }

      /* ---- 5. APPLE MUSIC / DIRECT HTML5 AUDIO ---- */
      var directUrl = rec.audioUrl || rec.previewUrl || '';
      if (effectiveProvider === 'apple' && !directUrl && rec.embedUrl) {
        mountEl.innerHTML =
          '<iframe class="embed-mount embed-mount--apple" title="Apple Music Player" ' +
          'allow="autoplay *; encrypted-media *; fullscreen *" ' +
          'src="' + rec.embedUrl + '"></iframe>';
        active = {
          provider: 'apple-embed',
          ready: true,
          wantPlay: wantPlay,
          startedOnce: true,
          play: function () {},
          pause: function () {},
          seek: function () {},
          setRate: function () {},
          setVolume: function () {},
          destroy: function () {}
        };
        if (cb.onReady) cb.onReady({ duration: 0 });
        return;
      }

      if (directUrl) {
        var audio = document.createElement('audio');
        audio.crossOrigin = 'anonymous';
        audio.preload = 'metadata';
        audio.src = directUrl;
        audio.volume = volume / 100;
        audio.playbackRate = playbackRate;
        mountEl.innerHTML = '';
        mountEl.appendChild(audio);

        if (global.InilAudioFX) {
          global.InilAudioFX.attachAudioAnalyser(audio);
        }

        audio.addEventListener('loadedmetadata', function () {
          if (token !== sessionToken) return;
          active.ready = true;
          if (cb.onReady) cb.onReady({ duration: audio.duration || 0 });
        });
        audio.addEventListener('play', function () {
          if (token !== sessionToken) return;
          active.startedOnce = true;
          if (cb.onState) cb.onState('playing');
        });
        audio.addEventListener('pause', function () {
          if (token !== sessionToken) return;
          if (!audio.ended && cb.onState) cb.onState('paused');
        });
        audio.addEventListener('ended', function () {
          if (token !== sessionToken) return;
          if (cb.onState) cb.onState('ended');
        });
        audio.addEventListener('timeupdate', function () {
          if (token !== sessionToken) return;
          if (cb.onProgress) cb.onProgress(audio.currentTime || 0, audio.duration || 0);
        });
        audio.addEventListener('error', function () {
          if (token !== sessionToken) return;
          // Retry without crossOrigin in case server disallows CORS headers on audio stream
          if (audio.crossOrigin) {
            audio.crossOrigin = null;
            audio.src = directUrl;
            return;
          }
          if (cb.onFallback) cb.onFallback('default');
        });

        active = {
          provider: 'audio',
          ready: true,
          wantPlay: wantPlay,
          startedOnce: false,
          play: function () {
            this.wantPlay = true;
            audio.play().catch(function () {});
          },
          pause: function () {
            this.wantPlay = false;
            audio.pause();
          },
          seek: function (sec) {
            try { audio.currentTime = sec; } catch (e) {}
          },
          setRate: function (r) {
            try { audio.playbackRate = r; } catch (e) {}
          },
          setVolume: function (v) {
            try { audio.volume = Math.max(0, Math.min(1, v / 100)); } catch (e) {}
          },
          destroy: function () {
            try { audio.pause(); audio.src = ''; } catch (e) {}
          }
        };
        if (cb.onReady) cb.onReady({ duration: 0 });
        if (wantPlay) active.play();
      }
    }

    return {
      mount: mount,
      destroy: destroy,
      play: function () { if (active && active.play) active.play(); },
      pause: function () { if (active && active.pause) active.pause(); },
      seek: function (sec) { if (active && active.seek) active.seek(sec); },
      setRate: function (r) { if (active && active.setRate) active.setRate(r); },
      setVolume: function (v) { if (active && active.setVolume) active.setVolume(v); },
      isReady: function () { return !!(active && active.ready); },
      getProvider: function () { return active ? active.provider : null; }
    };
  }

  global.InilPlayerEngine = {
    createEngine: createEngine
  };
})(window);
