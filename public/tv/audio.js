// Enkel lydmotor med Web Audio API. Alle lyder lages med oscillatorer og støy,
// så vi trenger ingen lydfiler. Spillene bruker Sfx.tone() og Sfx.noise().
//
// Nettlesere tillater ikke lyd før brukeren har klikket/trykket en tast på siden,
// derfor kaller tv.js Sfx.unlock() ved første klikk eller tastetrykk.
(function (root) {
  const Sfx = {
    ctx: null,
    master: null,
    noiseBuffer: null,
    volume: 0.7,

    // Lager AudioContext (første gang) og "vekker" den.
    unlock() {
      try {
        if (!this.ctx) {
          const AC = root.AudioContext || root.webkitAudioContext;
          if (!AC) return;
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = this.volume;
          this.master.connect(this.ctx.destination);

          // Ett sekund med hvit støy som vi gjenbruker til "whoosh" og smell.
          const len = this.ctx.sampleRate;
          this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const data = this.noiseBuffer.getChannelData(0);
          for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
      } catch (e) {
        /* Ingen lyd – spillet fungerer likevel. */
      }
    },

    get ready() {
      return !!(this.ctx && this.ctx.state === 'running');
    },

    // En tone som kan gli fra én frekvens til en annen.
    // { freq, to, dur, type, vol, delay, attack }
    tone(o) {
      if (!this.ready) return;
      const t0 = this.ctx.currentTime + (o.delay || 0);
      const dur = o.dur || 0.2;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(o.freq || 440, t0);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + dur);
      const vol = o.vol !== undefined ? o.vol : 0.3;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + (o.attack || 0.01));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    },

    // Filtrert støy – til whoosh, dunk og publikumsjubel.
    // { dur, vol, delay, filter: 'lowpass'|'bandpass'|'highpass', freq, to, q }
    noise(o) {
      if (!this.ready) return;
      const t0 = this.ctx.currentTime + (o.delay || 0);
      const dur = o.dur || 0.2;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = o.filter || 'lowpass';
      filter.frequency.setValueAtTime(o.freq || 1000, t0);
      if (o.to) filter.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + dur);
      filter.Q.value = o.q || 1;
      const gain = this.ctx.createGain();
      const vol = o.vol !== undefined ? o.vol : 0.3;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + (o.attack || 0.01));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter).connect(gain).connect(this.master);
      src.start(t0, Math.random() * 0.5);
      src.stop(t0 + dur + 0.05);
    },
  };

  root.Sfx = Sfx;
})(typeof window !== 'undefined' ? window : globalThis);
