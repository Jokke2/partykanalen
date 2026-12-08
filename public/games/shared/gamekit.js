// =============================================================================
// GameKit – felles verktøy for alle spillene i Partykanalen.
//
// Her ligger ting flere spill trenger, så de ser og høres like ut:
//   - tekst, avrundede rektangler og kula med øyne (spillerfiguren)
//   - poengtavle, nedtelling, bannere ("KJØR!"), partikler og konfetti
//   - vinnerskjerm og vanlige lydeffekter
//
// Fungerer også i Node (uten tegning), slik at spillogikken kan testes.
// =============================================================================
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const FONT = '"Segoe UI", "Arial Black", Arial, sans-serif';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  // Lyd som ikke gjør noe (brukes når spillet kjører uten lyd, f.eks. i tester).
  const silentAudio = { tone() {}, noise() {} };

  // ---------- Tekst og former ----------
  function text(ctx, str, x, y, size, color, opts) {
    opts = opts || {};
    ctx.font = `${opts.weight || 900} ${size}px ${FONT}`;
    ctx.textAlign = opts.align || 'center';
    ctx.textBaseline = 'middle';
    const mw = opts.maxWidth;
    if (opts.outline) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = opts.outline;
      ctx.strokeStyle = opts.outlineColor || 'rgba(0,0,0,0.75)';
      if (mw) ctx.strokeText(str, x, y, mw); else ctx.strokeText(str, x, y);
    }
    ctx.fillStyle = color;
    if (mw) ctx.fillText(str, x, y, mw); else ctx.fillText(str, x, y);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Navnet slik det vises på TV-en (store bokstaver).
  function label(info) {
    return String((info && info.name) || '').toUpperCase();
  }

  // ---------- Spillerfiguren: en kule med øyne ----------
  // o: { lookX, lookY, blink, squash, glow, mood: null | 'push' | 'happy' | 'dizzy' }
  function drawBall(ctx, x, y, r, info, o) {
    o = o || {};
    const sq = (o.squash || 0) * 0.18;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 + sq, 1 - sq);

    if (o.glow) {
      ctx.shadowColor = info.light;
      ctx.shadowBlur = r * 1.3;
    }
    const grad = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
    grad.addColorStop(0, info.light);
    grad.addColorStop(0.45, info.color);
    grad.addColorStop(1, info.dark);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(2, r * 0.08);
    ctx.strokeStyle = info.dark;
    ctx.stroke();

    const lx = o.lookX || 0;
    const ly = o.lookY || 0;
    for (const side of [-1, 1]) {
      const ex = side * r * 0.33 + lx * r * 0.2;
      const ey = -r * 0.12 + ly * r * 0.16;
      const ew = r * 0.23;
      const eh = r * 0.29;

      if (o.mood === 'happy') {
        // Glade øyne: små buer ^ ^
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = r * 0.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(ex, ey + eh * 0.3, ew * 0.8, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
        continue;
      }
      if (o.mood === 'dizzy') {
        // Svimle øyne: x x
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = r * 0.08;
        ctx.lineCap = 'round';
        const k = ew * 0.7;
        ctx.beginPath();
        ctx.moveTo(ex - k, ey - k); ctx.lineTo(ex + k, ey + k);
        ctx.moveTo(ex + k, ey - k); ctx.lineTo(ex - k, ey + k);
        ctx.stroke();
        continue;
      }

      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(ex, ey, ew, o.blink ? eh * 0.12 : eh, 0, 0, TAU);
      ctx.fill();

      if (!o.blink) {
        const px = ex + lx * ew * 0.45;
        const py = ey + ly * eh * 0.45;
        ctx.fillStyle = '#151515';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.12, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(px - r * 0.04, py - r * 0.05, r * 0.04, 0, TAU);
        ctx.fill();
      }

      if (o.mood === 'push') {
        // Bestemte øyenbryn
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = r * 0.09;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - side * ew, ey - eh * 1.25);
        ctx.lineTo(ex + side * ew * 0.9, ey - eh * 0.85);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Øyne som ser rundt og blunker – brukes av alle spillerfigurer.
  function createEyes() {
    return { lookX: 0, lookY: 0, blink: 0, blinkT: rand(1, 4) };
  }
  function updateEyes(e, tx, ty, dt) {
    const k = Math.min(1, dt * 10);
    e.lookX += (tx - e.lookX) * k;
    e.lookY += (ty - e.lookY) * k;
    e.blinkT -= dt;
    if (e.blinkT <= 0) {
      e.blink = 0.13;
      e.blinkT = rand(2, 5);
    }
    e.blink = Math.max(0, e.blink - dt);
  }

  // ---------- Bannere ("KJØR!", "MÅL!") ----------
  function createBanners() {
    let list = [];
    return {
      add(textStr, color, dur, opts) {
        opts = opts || {};
        list.push({ text: textStr, color, dur, t: 0, y: opts.y || 540, size: opts.size || 150 });
      },
      clear() { list = []; },
      update(dt) { list = list.filter((b) => (b.t += dt) < b.dur); },
      draw(ctx, cx) {
        for (const b of list) {
          const pop = Math.min(1, b.t / 0.15);
          ctx.globalAlpha = clamp((b.dur - b.t) / 0.3, 0, 1);
          text(ctx, b.text, cx, b.y, b.size * (0.6 + 0.4 * pop), b.color,
            { outline: Math.max(10, b.size * 0.13), maxWidth: 1800 });
          ctx.globalAlpha = 1;
        }
      },
    };
  }

  // ---------- Partikler ----------
  function createParticles() {
    const list = [];
    return {
      list,
      spawn(x, y, n, color, speed) {
        for (let i = 0; i < n; i++) {
          const a = rand(0, TAU);
          const s = rand(0.3, 1) * speed;
          list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.3, 0.7), max: 0.7, color, size: rand(4, 9) });
        }
      },
      clear() { list.length = 0; },
      update(dt) {
        for (let i = list.length - 1; i >= 0; i--) {
          const p = list[i];
          p.life -= dt;
          if (p.life <= 0) { list.splice(i, 1); continue; }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= Math.exp(-3 * dt);
          p.vy *= Math.exp(-3 * dt);
        }
      },
      draw(ctx) {
        for (const p of list) {
          ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, TAU);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      },
    };
  }

  // ---------- Konfetti på vinnerskjermen ----------
  function createConfetti(W, H) {
    const list = [];
    let t = 0;
    return {
      start(colors) {
        list.length = 0;
        for (let i = 0; i < 180; i++) {
          list.push({
            x: rand(0, W), y: rand(-H, 0), vx: rand(-60, 60), vy: rand(160, 340),
            rot: rand(0, TAU), vr: rand(-6, 6), w: rand(10, 20), h: rand(6, 12),
            color: colors[i % colors.length],
          });
        }
      },
      clear() { list.length = 0; },
      update(dt) {
        t += dt;
        for (const c of list) {
          c.x += (c.vx + Math.sin(t * 2 + c.rot) * 40) * dt;
          c.y += c.vy * dt;
          c.rot += c.vr * dt;
          if (c.y > H + 20) { c.y = rand(-80, -20); c.x = rand(0, W); }
        }
      },
      draw(ctx) {
        for (const c of list) {
          ctx.save();
          ctx.translate(c.x, c.y);
          ctx.rotate(c.rot);
          ctx.fillStyle = c.color;
          ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
          ctx.restore();
        }
      },
    };
  }

  // ---------- Poengtavle øverst: NAVN ● ● ○   RUNDE 2   ○ ● ● NAVN ----------
  // o: { cx, y, players: [info, info], score: [a, b], winScore, label, sublabel }
  function drawScoreboard(ctx, o) {
    const pip = 44;
    const w = 780 + o.winScore * pip * 2;
    const h = 112;
    const x = o.cx - w / 2;
    const y = o.y || 26;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    roundRect(ctx, x, y, w, h, 30);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const [a, b] = o.players;
    text(ctx, label(a), x + 36, y + h / 2, 44, a.light, { align: 'left', maxWidth: 200 });
    text(ctx, label(b), x + w - 36, y + h / 2, 44, b.light, { align: 'right', maxWidth: 200 });

    for (let s = 0; s < 2; s++) {
      for (let i = 0; i < o.winScore; i++) {
        const px = s === 0 ? x + 270 + i * pip : x + w - 270 - i * pip;
        ctx.beginPath();
        ctx.arc(px, y + h / 2, 16, 0, TAU);
        if (o.score[s] > i) {
          ctx.fillStyle = o.players[s].color;
          ctx.fill();
          ctx.strokeStyle = '#fff';
        } else {
          ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        }
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    }
    text(ctx, o.label || '', o.cx, y + h / 2 - 12, 34, '#fff');
    text(ctx, o.sublabel || '', o.cx, y + h / 2 + 26, 22, 'rgba(255,255,255,0.6)', { weight: 600 });
  }

  // ---------- Nedtelling 3-2-1 ----------
  function drawCountdown(ctx, left, cx, cy, sub) {
    const n = Math.ceil(left);
    if (n <= 0) return;
    const frac = left - Math.floor(left); // 1 -> 0 i løpet av hvert sekund
    ctx.globalAlpha = clamp(frac * 2.5, 0, 1);
    text(ctx, String(n), cx, cy, 260 * (1 + frac * 0.35), '#fff', { outline: 22 });
    ctx.globalAlpha = 1;
    if (sub) text(ctx, sub, cx, cy + 230, 56, '#ffcf4a', { outline: 10 });
  }

  // ---------- Vinnerskjerm ----------
  // o: { W, H, info, scoreText, stateTime, time, confetti }
  function drawWinnerScreen(ctx, o) {
    const cx = o.W / 2;
    ctx.fillStyle = `rgba(8,8,20,${Math.min(0.72, o.stateTime * 1.2)})`;
    ctx.fillRect(0, 0, o.W, o.H);
    if (o.confetti) o.confetti.draw(ctx);

    const appear = Math.min(1, o.stateTime * 2);
    const bounce = Math.abs(Math.sin(o.time * 3.2)) * 40;
    drawBall(ctx, cx, 560 - bounce, 150 * appear, o.info, { mood: 'happy', squash: bounce < 6 ? 0.5 : 0 });
    text(ctx, `${label(o.info)} VINNER!`, cx, 260, 150 * (0.7 + 0.3 * appear), o.info.light, { outline: 22, maxWidth: 1700 });
    if (o.scoreText) text(ctx, o.scoreText, cx, 800, 90, '#fff', { outline: 14 });
  }

  // ---------- Vanlige lyder (sfx = Sfx fra tv/audio.js) ----------
  const sounds = {
    beep(sfx) { sfx.tone({ freq: 520, dur: 0.16, type: 'square', vol: 0.16 }); },
    go(sfx) { sfx.tone({ freq: 880, to: 1320, dur: 0.35, type: 'square', vol: 0.18 }); },
    roundWin(sfx, delay) {
      [523, 659, 784].forEach((f, i) => sfx.tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.25, delay: (delay || 0) + i * 0.12 }));
    },
    fanfare(sfx) {
      [523, 659, 784, 1047].forEach((f, i) => sfx.tone({ freq: f, dur: 0.25, type: 'square', vol: 0.14, delay: i * 0.14 }));
      [523, 659, 784].forEach((f) => sfx.tone({ freq: f * 2, dur: 1.2, type: 'triangle', vol: 0.12, delay: 0.6 }));
      sfx.noise({ filter: 'bandpass', freq: 1500, q: 0.6, dur: 1.8, vol: 0.12, attack: 0.3, delay: 0.3 });
    },
    whoosh(sfx) {
      sfx.noise({ filter: 'bandpass', freq: 500, to: 2600, q: 1.2, dur: 0.28, vol: 0.35 });
    },
    crash(sfx) {
      sfx.noise({ filter: 'lowpass', freq: 900, to: 120, dur: 0.6, vol: 0.5 });
      sfx.tone({ freq: 160, to: 40, dur: 0.5, type: 'sawtooth', vol: 0.18 });
    },
  };

  // Samlet nedtelling med pip, brukt av alle spillene: returnerer true når den er ferdig.
  function createCountdown(seconds, sfx) {
    let left = 0;
    let lastShown = 0;
    return {
      start() { left = seconds; lastShown = 0; },
      get left() { return left; },
      update(dt) {
        left -= dt;
        const n = Math.ceil(left);
        if (n !== lastShown && n > 0) {
          lastShown = n;
          sounds.beep(sfx);
        }
        return left <= 0;
      },
    };
  }

  root.GameKit = {
    TAU, clamp, rand, silentAudio,
    text, roundRect, label, drawBall, createEyes, updateEyes,
    createBanners, createParticles, createConfetti, createCountdown,
    drawScoreboard, drawCountdown, drawWinnerScreen, sounds,
  };
})(typeof window !== 'undefined' ? window : globalThis);
