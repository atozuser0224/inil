/**
 * INIL — Multi-Provider Link Parser & Metadata Fetcher
 * Supports YouTube, YouTube Music, Spotify, SoundCloud, Apple Music, Vimeo, and Direct Audio URLs.
 */
(function (global) {
  'use strict';

  var PROVIDERS = {
    youtube: { label: 'YouTube', badge: 'YT', color: '#C4452B' },
    spotify: { label: 'Spotify', badge: 'SP', color: '#2F8F5B' },
    soundcloud: { label: 'SoundCloud', badge: 'SC', color: '#C96A2B' },
    apple: { label: 'Apple Music', badge: 'AM', color: '#B84A5B' },
    vimeo: { label: 'Vimeo', badge: 'VM', color: '#3E729A' },
    audio: { label: 'Audio', badge: 'AU', color: '#C9A461' }
  };

  function normalizeInput(raw) {
    var input = String(raw || '').trim();
    if (!input) return '';
    if (/^spotify:[a-z]+:[A-Za-z0-9]+/i.test(input)) return input;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) {
      input = 'https://' + input;
    }
    return input;
  }

  function parseYouTubeId(url) {
    var host = url.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
    var id = '';
    if (host === 'youtu.be') {
      id = url.pathname.split('/').filter(Boolean)[0] || '';
    } else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname === '/watch') {
        id = url.searchParams.get('v') || '';
      } else {
        var m = url.pathname.match(/^\/(shorts|embed|live|v|e)\/([A-Za-z0-9_-]+)/);
        if (m) id = m[2];
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
  }

  function parseSpotify(raw, url) {
    var uriMatch = raw.match(/^spotify:(track|album|playlist|episode|show):([A-Za-z0-9]+)$/i);
    if (uriMatch) {
      var kind0 = uriMatch[1].toLowerCase();
      var id0 = uriMatch[2];
      return {
        provider: 'spotify',
        kind: kind0,
        sourceId: id0,
        uri: 'spotify:' + kind0 + ':' + id0,
        canonicalUrl: 'https://open.spotify.com/' + kind0 + '/' + id0,
        embedUrl: 'https://open.spotify.com/embed/' + kind0 + '/' + id0 + '?utm_source=generator&theme=0',
        defaultTitle: 'Spotify ' + kind0.charAt(0).toUpperCase() + kind0.slice(1),
        defaultChannel: 'Spotify'
      };
    }
    if (!url) return null;
    var host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'open.spotify.com' && host !== 'play.spotify.com') return null;
    var m = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/i);
    if (!m) return null;
    var kind = m[1].toLowerCase();
    var id = m[2];
    return {
      provider: 'spotify',
      kind: kind,
      sourceId: id,
      uri: 'spotify:' + kind + ':' + id,
      canonicalUrl: 'https://open.spotify.com/' + kind + '/' + id,
      embedUrl: 'https://open.spotify.com/embed/' + kind + '/' + id + '?utm_source=generator&theme=0',
      defaultTitle: 'Spotify ' + kind.charAt(0).toUpperCase() + kind.slice(1),
      defaultChannel: 'Spotify'
    };
  }

  function parseSoundCloud(url) {
    var host = url.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
    if (host !== 'soundcloud.com' && host !== 'on.soundcloud.com') return null;
    var parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    if (host === 'soundcloud.com' && parts.length < 2) return null;
    var clean = 'https://' + host + url.pathname;
    return {
      provider: 'soundcloud',
      kind: parts[1] === 'sets' ? 'playlist' : 'track',
      sourceId: clean,
      canonicalUrl: clean,
      defaultTitle: decodeURIComponent(parts[parts.length - 1] || 'SoundCloud Track').replace(/[-_]+/g, ' '),
      defaultChannel: parts[0] ? decodeURIComponent(parts[0]) : 'SoundCloud'
    };
  }

  function parseAppleMusic(url) {
    var host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'music.apple.com' && host !== 'itunes.apple.com') return null;
    var parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 3) return null;
    var trackParam = url.searchParams.get('i');
    var lastId = (parts[parts.length - 1] || '').replace(/^id/, '');
    var lookupId = trackParam || (/^\d+$/.test(lastId) ? lastId : '');
    var slugTitle = decodeURIComponent(parts[parts.length - 2] || 'Apple Music').replace(/-/g, ' ');
    return {
      provider: 'apple',
      kind: trackParam || parts.indexOf('song') !== -1 ? 'track' : 'album',
      sourceId: lookupId || url.pathname,
      lookupId: lookupId,
      canonicalUrl: 'https://music.apple.com' + url.pathname + (trackParam ? '?i=' + trackParam : ''),
      embedUrl: 'https://embed.music.apple.com' + url.pathname + (trackParam ? '?i=' + trackParam : ''),
      defaultTitle: slugTitle,
      defaultChannel: 'Apple Music'
    };
  }

  function parseVimeo(url) {
    var host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return null;
    var m = url.pathname.match(/(?:\/video)?\/(\d+)/);
    if (!m) return null;
    var id = m[1];
    return {
      provider: 'vimeo',
      kind: 'video',
      sourceId: id,
      canonicalUrl: 'https://vimeo.com/' + id,
      defaultTitle: 'Vimeo #' + id,
      defaultChannel: 'Vimeo'
    };
  }

  function parseDirectAudio(url) {
    var path = url.pathname.toLowerCase();
    if (!/\.(mp3|m4a|wav|ogg|flac|aac|opus|webm)(\?.*)?$/i.test(path)) return null;
    var file = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || 'Audio Track');
    var cleanTitle = file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
    return {
      provider: 'audio',
      kind: 'file',
      sourceId: url.href,
      canonicalUrl: url.href,
      audioUrl: url.href,
      defaultTitle: cleanTitle || 'Direct Audio',
      defaultChannel: url.hostname
    };
  }

  function parseLink(raw) {
    var input = normalizeInput(raw);
    if (!input) return null;

    var spUri = parseSpotify(input, null);
    if (spUri) return spUri;

    var url;
    try {
      url = new URL(input);
    } catch (e) {
      return null;
    }

    var ytId = parseYouTubeId(url);
    if (ytId) {
      var isMusic = url.hostname.indexOf('music.youtube.com') !== -1;
      return {
        provider: 'youtube',
        kind: isMusic ? 'music' : 'video',
        sourceId: ytId,
        videoId: ytId,
        canonicalUrl: 'https://www.youtube.com/watch?v=' + ytId,
        artworkUrl: 'https://i.ytimg.com/vi/' + ytId + '/hqdefault.jpg',
        defaultTitle: isMusic ? 'YouTube Music' : 'YouTube 영상',
        defaultChannel: 'youtu.be/' + ytId
      };
    }

    var sp = parseSpotify(input, url);
    if (sp) return sp;

    var sc = parseSoundCloud(url);
    if (sc) return sc;

    var am = parseAppleMusic(url);
    if (am) return am;

    var vm = parseVimeo(url);
    if (vm) return vm;

    var au = parseDirectAudio(url);
    if (au) return au;

    return null;
  }

  function parseMany(text) {
    var lines = String(text || '').split(/[\r\n]+/);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var trimmed = lines[i].trim();
      if (!trimmed) continue;
      var parsed = parseLink(trimmed);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  function fetchJson(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (ctrl) ctrl.abort();
        reject(new Error('timeout'));
      }, timeoutMs || 6500);
      fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
        .then(function (r) {
          clearTimeout(timer);
          if (!r.ok) throw new Error('http ' + r.status);
          return r.json();
        })
        .then(resolve)
        .catch(function (err) {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  function fetchMetadata(parsed) {
    if (!parsed) return Promise.resolve({});

    if (parsed.provider === 'youtube') {
      return fetchJson('https://noembed.com/embed?url=' + encodeURIComponent(parsed.canonicalUrl), 6000)
        .then(function (data) {
          return {
            title: data.title || parsed.defaultTitle,
            channel: data.author_name || parsed.defaultChannel,
            artworkUrl: data.thumbnail_url || parsed.artworkUrl
          };
        })
        .catch(function () {
          return {
            title: parsed.defaultTitle,
            channel: parsed.defaultChannel,
            artworkUrl: parsed.artworkUrl
          };
        });
    }

    if (parsed.provider === 'spotify') {
      return fetchJson('https://open.spotify.com/oembed?url=' + encodeURIComponent(parsed.canonicalUrl), 6000)
        .then(function (data) {
          return {
            title: data.title || parsed.defaultTitle,
            channel: data.provider_name || 'Spotify',
            artworkUrl: data.thumbnail_url || ''
          };
        })
        .catch(function () {
          return { title: parsed.defaultTitle, channel: 'Spotify', artworkUrl: '' };
        });
    }

    if (parsed.provider === 'soundcloud') {
      return fetchJson('https://soundcloud.com/oembed?format=json&url=' + encodeURIComponent(parsed.canonicalUrl), 6000)
        .then(function (data) {
          return {
            title: data.title || parsed.defaultTitle,
            channel: data.author_name || parsed.defaultChannel,
            artworkUrl: data.thumbnail_url || ''
          };
        })
        .catch(function () {
          return { title: parsed.defaultTitle, channel: parsed.defaultChannel, artworkUrl: '' };
        });
    }

    if (parsed.provider === 'apple' && parsed.lookupId) {
      return fetchJson('https://itunes.apple.com/lookup?id=' + encodeURIComponent(parsed.lookupId), 6000)
        .then(function (data) {
          var item = data && data.results && data.results[0];
          if (!item) return { title: parsed.defaultTitle, channel: 'Apple Music' };
          var art = item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '600x600') : '';
          var dur = item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 0;
          return {
            title: item.trackName || item.collectionName || parsed.defaultTitle,
            channel: item.artistName || 'Apple Music',
            artworkUrl: art,
            previewUrl: item.previewUrl || '',
            durationSec: dur
          };
        })
        .catch(function () {
          return { title: parsed.defaultTitle, channel: 'Apple Music' };
        });
    }

    if (parsed.provider === 'vimeo') {
      return fetchJson('https://vimeo.com/api/oembed.json?url=' + encodeURIComponent(parsed.canonicalUrl), 6000)
        .then(function (data) {
          return {
            title: data.title || parsed.defaultTitle,
            channel: data.author_name || 'Vimeo',
            artworkUrl: data.thumbnail_url || '',
            durationSec: data.duration || 0
          };
        })
        .catch(function () {
          return { title: parsed.defaultTitle, channel: 'Vimeo', artworkUrl: '' };
        });
    }

    return Promise.resolve({
      title: parsed.defaultTitle,
      channel: parsed.defaultChannel,
      artworkUrl: parsed.artworkUrl || ''
    });
  }

  global.InilLinks = {
    PROVIDERS: PROVIDERS,
    parseLink: parseLink,
    parseMany: parseMany,
    fetchMetadata: fetchMetadata
  };
})(window);
