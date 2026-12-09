/**
 * INIL — Procedural Analog Audio FX & Analyser
 * Synthesizes tactile stylus drop/lift cues and optional vinyl surface warmth.
 * Zero external audio assets required.
 */
(function (global) {
  'use strict';

  var ctx = null;
  var crackleNode = null;
  var crackleGain = null;
  var crackleEnabled = false;
  var activeAnalyser = null;
  var analyserData = null;
  var connectedAudioEls = new WeakSet();

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
      return ctx;
    }
    var AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      ctx = new AudioCtx();
      return ctx;
    } catch (e) {
      return null;
    }
  }

  function playStylusDrop() {
    var c = ensureCtx();
    if (!c) return;
    try {
      var now = c.currentTime;
      // Soft damped mechanical thud on lead-in groove
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.085);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.12);

      // Brief needle groove contact tick
      var len = Math.floor(c.sampleRate * 0.045);
      var buf = c.createBuffer(1, len, c.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < len; i++) {
        var env = Math.exp(-i / (c.sampleRate * 0.012));
        ch[i] = (Math.random() * 2 - 1) * env * 0.35;
      }
      var noise = c.createBufferSource();
      var filter = c.createBiquadFilter();
      var nGain = c.createGain();
      filter.type = 'bandpass';
      filter.frequency.value = 1850;
      filter.Q.value = 1.4;
      nGain.gain.value = 0.09;
      noise.buffer = buf;
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(c.destination);
      noise.start(now + 0.02);
    } catch (e) {}
  }

  function playStylusLift() {
    var c = ensureCtx();
    if (!c) return;
    try {
      var now = c.currentTime;
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.055);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.07);
    } catch (e) {}
  }

  function startCrackleLoop() {
    var c = ensureCtx();
    if (!c || crackleNode) return;
    try {
      var seconds = 3;
      var len = c.sampleRate * seconds;
      var buf = c.createBuffer(1, len, c.sampleRate);
      var data = buf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0;
      for (var i = 0; i < len; i++) {
        var white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        var pink = (b0 + b1 + b2) * 0.14;
        var pop = Math.random() < 0.00055 ? (Math.random() * 2 - 1) * 0.55 : 0;
        data[i] = pink + pop;
      }
      var src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      var hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 340;

      var lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3800;

      var gain = c.createGain();
      gain.gain.value = 0.0;

      src.connect(hp);
      hp.connect(lp);
      lp.connect(gain);
      gain.connect(c.destination);
      src.start();

      crackleNode = src;
      crackleGain = gain;
    } catch (e) {}
  }

  function setCrackle(enabled, isPlaying) {
    crackleEnabled = !!enabled;
    if (crackleEnabled && !crackleNode) startCrackleLoop();
    if (!crackleGain || !ctx) return;
    var target = (crackleEnabled && isPlaying) ? 0.085 : 0.0;
    try {
      crackleGain.gain.setTargetAtTime(target, ctx.currentTime, 0.18);
    } catch (e) {}
  }

  function attachAudioAnalyser(audioEl) {
    if (!audioEl) return null;
    var c = ensureCtx();
    if (!c) return null;
    try {
      if (!connectedAudioEls.has(audioEl)) {
        var src = c.createMediaElementSource(audioEl);
        var analyser = c.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.78;
        src.connect(analyser);
        analyser.connect(c.destination);
        connectedAudioEls.add(audioEl);
        activeAnalyser = analyser;
        analyserData = new Uint8Array(analyser.frequencyBinCount);
      }
      return activeAnalyser;
    } catch (e) {
      return null;
    }
  }

  function sampleSpectrum(bars, isPlaying, tSec) {
    var out = new Array(bars);
    if (activeAnalyser && analyserData && isPlaying) {
      activeAnalyser.getByteFrequencyData(analyserData);
      var sum = 0;
      for (var k = 0; k < analyserData.length; k++) sum += analyserData[k];
      if (sum > 0) {
        for (var i = 0; i < bars; i++) {
          var idx = Math.floor((i / bars) * Math.min(24, analyserData.length));
          out[i] = analyserData[idx] / 255;
        }
        return out;
      }
    }
    // Harmonic turntable pulse fallback when using cross-origin iframe embeds
    for (var j = 0; j < bars; j++) {
      if (!isPlaying) {
        out[j] = 0.04;
      } else {
        var wave = 0.34 +
          0.22 * Math.sin(tSec * 3.4 + j * 0.55) +
          0.16 * Math.cos(tSec * 5.7 - j * 0.32) +
          0.12 * Math.sin(tSec * 1.9 + j * 1.1);
        out[j] = Math.max(0.08, Math.min(0.95, wave));
      }
    }
    return out;
  }

  global.InilAudioFX = {
    playStylusDrop: playStylusDrop,
    playStylusLift: playStylusLift,
    setCrackle: setCrackle,
    attachAudioAnalyser: attachAudioAnalyser,
    sampleSpectrum: sampleSpectrum
  };
})(window);
