// =============================================================================
// Airhockey – skyt pucken i motstanderens mål.
//
// Rød forsvarer målet til venstre, blå målet til høyre. Hver spiller styrer
// en "kølle" (en kule med øyne) med joysticken, men kan bare være på sin
// egen halvdel. SKUDD-knappen gir et kort, kraftig rykk.
//
// Fysikken kjøres i flere små delsteg per bilde, så en rask puck ikke
// "hopper" gjennom køllene. Testes i test/airhockey-logic.js.
// =============================================================================
(function (root) {
  'use strict';

  const K = root.GameKit;
  const { TAU, clamp } = K;

  const CFG = {
    left: 170,            // bordets kanter (innsiden av vantet)
    right: 1750,
    top: 190,
    bottom: 1010,
    goalHalf: 150,        // halve høyden på målåpningen

    malletR: 56,
    puckR: 30,
    malletSpeed: 950,     // fart ved full joystick (px/s)
    malletResponse: 14,   // hvor raskt køllen når ønsket fart (høyere = kvikkere)

    shotSpeed: 1750,      // fart i et SKUDD-rykk
    shotTime: 0.16,       // hvor lenge rykket varer (s)
    shotCooldown: 1.0,    // nedkjøling (s)
    shotBonus: 350,       // ekstra fart til pucken når den treffes under et rykk

    puckFriction: 0.35,   // lite friksjon – det er jo luftputebord
    puckMax: 2300,        // makshastighet for pucken
    wallBounce: 0.88,
    hitBounce: 0.95,
    substeps: 4,          // delsteg per 1/60 sekund

    countdown: 3,
    goalPause: 2.0,       // pause etter mål
    stallTime: 4,         // står pucken (nesten) stille så lenge, legges den i midten igjen
    winScore: 5,          // først til 5 mål
  };

  const CX = (CFG.left + CFG.right) / 2;
  const CY = (CFG.top + CFG.bottom) / 2;

  function create(host) {
    const W = host.width || 1920;
    const H = host.height || 1080;
    const INFO = host.players;
    const sfx = host.audio || K.silentAudio;
    const MR = CFG.malletR;
    const PR = CFG.puckR;

    // state: 'idle' | 'countdown' | 'playing' | 'goal' | 'matchOver'
    let state = 'idle';
    let stateTime = 0;
    let time = 0;
    let score = [0, 0];
    let lastScorer = null;
    let matchWinner = null;
    let shake = 0;
    let seq = 0;
    let wallSoundCd = 0;
    const stall = { x: 0, y: 0, t: 0 };   // anti-stopp: hvor var pucken for litt siden?
    const banners = K.createBanners();
    const particles = K.createParticles();
    const confetti = K.createConfetti(W, H);
    const countdown = K.createCountdown(CFG.countdown, sfx);

    const mallets = [makeMallet(0), makeMallet(1)];
    const puck = { x: CX, y: CY, vx: 0, vy: 0, trail: [], inGoal: false, spin: 0 };
    resetPositions(null);

    function makeMallet(slot) {
      return {
        slot, x: 0, y: 0, vx: 0, vy: 0, ivx: 0, ivy: 0, sx: 0, sy: 0,
        shotT: 0, shotCd: 0, cooldownId: 0, squash: 0,
        eyes: K.createEyes(), buzz: null,
      };
    }

    // Halvdelen hver kølle kan bevege seg på.
    function bounds(m) {
      return m.slot === 0
        ? { minX: CFG.left + MR, maxX: CX - MR }
        : { minX: CX + MR, maxX: CFG.right - MR };
    }

    // Etter mål legges pucken på siden til den som slapp inn målet.
    function resetPositions(serveTo) {
      mallets.forEach((m) => {
        m.x = m.slot === 0 ? CFG.left + 200 : CFG.right - 200;
        m.y = CY;
        m.vx = m.vy = 0;
        m.shotT = 0;
      });
      puck.x = serveTo === 0 ? CX - 260 : serveTo === 1 ? CX + 260 : CX;
      puck.y = CY;
      puck.vx = puck.vy = 0;
      puck.inGoal = false;
      puck.trail.length = 0;
      stall.x = puck.x;
      stall.y = puck.y;
      stall.t = 0;
    }

    // Anti-stopp: har pucken ikke kommet seg av flekken på en stund (f.eks. klemt i et hjørne),
    // legges den i midten igjen.
    function checkStall(dt) {
      stall.t += dt;
      if (stall.t < CFG.stallTime) return;
      if (Math.hypot(puck.x - stall.x, puck.y - stall.y) < 40) {
        puck.x = CX;
        puck.y = CY;
        puck.vx = puck.vy = 0;
        puck.trail.length = 0;
        particles.spawn(CX, CY, 16, '#ffffff', 250);
        banners.add('NY PUCK', '#ffffff', 1.2, { y: CY - 160, size: 70 });
        sfx.tone({ freq: 660, to: 990, dur: 0.2, type: 'triangle', vol: 0.15 });
      }
      stall.x = puck.x;
      stall.y = puck.y;
      stall.t = 0;
    }

    function setState(s) {
      state = s;
      stateTime = 0;
      sendAll();
    }

    // ---------- Status til mobilene ----------
    function statusText(slot) {
      switch (state) {
        case 'countdown': return 'Gjør deg klar!';
        case 'playing': return slot === 0 ? 'Skyt pucken i målet til høyre →' : '← Skyt pucken i målet til venstre';
        case 'goal': return lastScorer === slot ? 'MÅL! 🎉' : 'Baklengs … forsvar målet!';
        case 'matchOver': return matchWinner === slot ? 'DU VANT KAMPEN! 🏆' : `${INFO[1 - slot].name} vant kampen`;
        default: return '';
      }
    }

    function sendState(slot) {
      const m = mallets[slot];
      host.setControllerState(slot, {
        actionLabel: 'SKUDD',
        status: statusText(slot),
        canAct: state === 'playing',
        cooldown: m.shotCd > 0
          ? { id: m.cooldownId, remainingMs: Math.round(m.shotCd * 1000), totalMs: CFG.shotCooldown * 1000 }
          : null,
        score: score.slice(),
        winScore: CFG.winScore,
        result: state === 'matchOver' ? (matchWinner === slot ? 'win' : 'lose') : null,
        buzz: m.buzz,
      });
    }
    function sendAll() { sendState(0); sendState(1); }

    // ---------- Input ----------
    function onInput(slot, msg) {
      const m = mallets[slot];
      if (!m) return;
      if (msg.type === 'move') {
        m.sx = clamp(Number(msg.x) || 0, -1, 1);
        m.sy = clamp(Number(msg.y) || 0, -1, 1);
      } else if (msg.type === 'button' && msg.id === 'action' && msg.down) {
        tryShot(m);
      }
    }

    // SKUDD: kort rykk i joystick-retningen (eller mot pucken).
    function tryShot(m) {
      if (state !== 'playing' || m.shotCd > 0) return;
      let dx = m.sx;
      let dy = m.sy;
      if (Math.hypot(dx, dy) < 0.2) { dx = puck.x - m.x; dy = puck.y - m.y; }
      const d = Math.hypot(dx, dy) || 1;
      m.vx = (dx / d) * CFG.shotSpeed;
      m.vy = (dy / d) * CFG.shotSpeed;
      m.shotT = CFG.shotTime;
      m.shotCd = CFG.shotCooldown;
      m.cooldownId = ++seq;
      m.squash = 0.5;
      K.sounds.whoosh(sfx);
      sendState(m.slot);
    }

    // ---------- Fysikk ----------
    function moveMallet(m, h, inputEnabled) {
      if (m.shotT > 0) {
        m.shotT -= h; // under rykket beholdes farten
      } else {
        let sx = inputEnabled ? m.sx : 0;
        let sy = inputEnabled ? m.sy : 0;
        const mag = Math.hypot(sx, sy);
        if (mag > 1) { sx /= mag; sy /= mag; }
        // Farten nærmer seg ønsket fart raskt (føles direkte, men ikke rykkete).
        const k = 1 - Math.exp(-CFG.malletResponse * h);
        m.vx += (sx * CFG.malletSpeed - m.vx) * k;
        m.vy += (sy * CFG.malletSpeed - m.vy) * k;
      }
      m.x += m.vx * h;
      m.y += m.vy * h;
      // Husk farten FØR grensene: en kølle som presser mot midtlinjen skal fortsatt kunne slå pucken.
      m.ivx = m.vx;
      m.ivy = m.vy;

      // Hold køllen på egen halvdel og innenfor vantet.
      const b = bounds(m);
      if (m.x < b.minX) { m.x = b.minX; m.vx = Math.max(0, m.vx); }
      if (m.x > b.maxX) { m.x = b.maxX; m.vx = Math.min(0, m.vx); }
      if (m.y < CFG.top + MR) { m.y = CFG.top + MR; m.vy = Math.max(0, m.vy); }
      if (m.y > CFG.bottom - MR) { m.y = CFG.bottom - MR; m.vy = Math.min(0, m.vy); }
    }

    function movePuck(h) {
      puck.x += puck.vx * h;
      puck.y += puck.vy * h;
      const inMouth = Math.abs(puck.y - CY) < CFG.goalHalf;

      // Topp og bunn
      if (puck.y - PR < CFG.top) { puck.y = CFG.top + PR; if (puck.vy < 0) { puck.vy = -puck.vy * CFG.wallBounce; wallHit(); } }
      if (puck.y + PR > CFG.bottom) { puck.y = CFG.bottom - PR; if (puck.vy > 0) { puck.vy = -puck.vy * CFG.wallBounce; wallHit(); } }

      // Venstre og høyre: vegg, unntatt i målåpningen.
      for (const side of [-1, 1]) {
        const wall = side < 0 ? CFG.left : CFG.right;
        const past = side < 0 ? puck.x - PR < wall : puck.x + PR > wall;
        if (!past) continue;
        if (inMouth || puck.inGoal) {
          // Inne i målet: hold pucken mellom stolpene.
          if ((side < 0 && puck.x < wall) || (side > 0 && puck.x > wall)) {
            puck.inGoal = true;
            // Først inne er den inne: pucken glir alltid helt inn (ingen blir liggende i åpningen).
            puck.vx = side < 0 ? Math.min(puck.vx, -150) : Math.max(puck.vx, 150);
            const lim = CFG.goalHalf - PR;
            if (puck.y < CY - lim) { puck.y = CY - lim; puck.vy = Math.abs(puck.vy) * 0.5; }
            if (puck.y > CY + lim) { puck.y = CY + lim; puck.vy = -Math.abs(puck.vy) * 0.5; }
          }
          // Helt inne: mål!
          if ((side < 0 && puck.x < wall - PR) || (side > 0 && puck.x > wall + PR)) {
            goal(side < 0 ? 1 : 0);
            return;
          }
        } else {
          puck.x = side < 0 ? wall + PR : wall - PR;
          if (puck.vx * side > 0) { puck.vx = -puck.vx * CFG.wallBounce; wallHit(); }
        }
      }
    }

    function wallHit() {
      const sp = Math.hypot(puck.vx, puck.vy);
      if (sp > 120 && wallSoundCd <= 0) {
        wallSoundCd = 0.05;
        sfx.noise({ filter: 'highpass', freq: 1800, dur: 0.05, vol: clamp(sp / 2500, 0.05, 0.3) });
        sfx.tone({ freq: 240, dur: 0.06, type: 'triangle', vol: clamp(sp / 4000, 0.03, 0.2) });
      }
    }

    // Holder pucken innenfor vantet (unntatt i målåpningen). Returnerer true hvis den ble flyttet.
    function keepPuckInside() {
      let moved = false;
      if (puck.y < CFG.top + PR) { puck.y = CFG.top + PR; moved = true; }
      if (puck.y > CFG.bottom - PR) { puck.y = CFG.bottom - PR; moved = true; }
      if (Math.abs(puck.y - CY) >= CFG.goalHalf) {
        if (puck.x < CFG.left + PR) { puck.x = CFG.left + PR; moved = true; }
        if (puck.x > CFG.right - PR) { puck.x = CFG.right - PR; moved = true; }
      }
      return moved;
    }

    // Køllen er "uendelig tung": pucken spretter av den, og får med seg køllens fart.
    function hitPuck(m) {
      const dx = puck.x - m.x;
      const dy = puck.y - m.y;
      const d = Math.hypot(dx, dy);
      const minD = MR + PR;
      if (d >= minD || d === 0) return;
      const nx = dx / d;
      const ny = dy / d;
      puck.x = m.x + nx * minD;
      puck.y = m.y + ny * minD;

      // Pucken må aldri dyttes gjennom vantet. Er den klemt mellom kølle og vant,
      // er det køllen som må vike (ellers blir pucken sittende fast i hjørnet).
      if (keepPuckInside()) {
        const ex = m.x - puck.x;
        const ey = m.y - puck.y;
        const ed = Math.hypot(ex, ey) || 1;
        if (ed < minD) {
          m.x = puck.x + (ex / ed) * minD;
          m.y = puck.y + (ey / ed) * minD;
          m.vx = m.vy = 0;
        }
      }

      const mvx = m.ivx || 0;
      const mvy = m.ivy || 0;
      const rel = (puck.vx - mvx) * nx + (puck.vy - mvy) * ny;
      if (rel >= 0) return;
      puck.vx -= (1 + CFG.hitBounce) * rel * nx;
      puck.vy -= (1 + CFG.hitBounce) * rel * ny;
      // Et ekte bord er aldri helt perfekt: litt tilfeldig avbøyning (±2,5°).
      const a = K.rand(-0.044, 0.044);
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const vx = puck.vx;
      puck.vx = vx * c - puck.vy * sn;
      puck.vy = vx * sn + puck.vy * c;
      const shot = m.shotT > 0;
      if (shot) {
        puck.vx += nx * CFG.shotBonus;
        puck.vy += ny * CFG.shotBonus;
      }
      const sp = Math.hypot(puck.vx, puck.vy);
      if (sp > CFG.puckMax) { puck.vx *= CFG.puckMax / sp; puck.vy *= CFG.puckMax / sp; }

      const strength = clamp(-rel / 1800, 0, 1);
      m.squash = Math.max(m.squash, 0.2 + strength * 0.5);
      if (shot) shake = Math.max(shake, 10);
      particles.spawn(m.x + nx * MR, m.y + ny * MR, 4 + Math.round(strength * 12), shot ? '#ffe680' : '#ffffff', 150 + strength * 300);
      sfx.tone({ freq: 380 + strength * 500, to: 200, dur: 0.07, type: 'square', vol: 0.1 + strength * 0.2 });
      sfx.noise({ filter: 'highpass', freq: 1200, dur: 0.04, vol: 0.12 + strength * 0.2 });
    }

    function stepPhysics(dt, inputEnabled, puckActive) {
      const n = CFG.substeps;
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        for (const m of mallets) moveMallet(m, h, inputEnabled);
        if (!puckActive) continue;
        movePuck(h);
        if (state !== 'playing') return; // mål ble scoret i dette delsteget
        for (const m of mallets) hitPuck(m);
      }
      const damp = Math.exp(-CFG.puckFriction * dt);
      puck.vx *= damp;
      puck.vy *= damp;

      for (const m of mallets) {
        if (m.shotCd > 0) {
          m.shotCd -= dt;
          if (m.shotCd <= 0) { m.shotCd = 0; sendState(m.slot); }
        }
      }
    }

    function goal(scorer) {
      score[scorer]++;
      lastScorer = scorer;
      const info = INFO[scorer];
      mallets[scorer].buzz = { id: ++seq, ms: 200 };
      mallets[1 - scorer].buzz = { id: ++seq, ms: 400 };
      banners.add('MÅL!', info.light, CFG.goalPause, { y: CY - 60, size: 200 });
      banners.add(K.label(info), '#ffffff', CFG.goalPause, { y: CY + 110, size: 80 });
      particles.spawn(scorer === 0 ? CFG.right : CFG.left, CY, 40, info.light, 600);
      shake = 16;
      // Målhorn + jubel
      sfx.tone({ freq: 220, dur: 0.7, type: 'sawtooth', vol: 0.15 });
      sfx.tone({ freq: 277, dur: 0.7, type: 'sawtooth', vol: 0.12 });
      sfx.noise({ filter: 'bandpass', freq: 1400, q: 0.5, dur: 1.4, vol: 0.15, attack: 0.15 });
      setState('goal');
    }

    function endMatch(winner) {
      matchWinner = winner;
      banners.clear();
      confetti.start(['#ffcf4a', '#ffffff', INFO[0].color, INFO[1].color, '#7dff9a', '#8ae8ff']);
      K.sounds.fanfare(sfx);
      setState('matchOver');
      host.matchOver(winner);
    }

    // ---------- Hovedoppdatering ----------
    function update(dt) {
      time += dt;
      stateTime += dt;
      wallSoundCd -= dt;
      shake = Math.max(0, shake - dt * 45);
      banners.update(dt);
      particles.update(dt);

      switch (state) {
        case 'countdown':
          stepPhysics(dt, true, false); // køllene kan varme opp, pucken ligger stille
          if (countdown.update(dt)) {
            banners.add('KJØR!', '#ffcf4a', 0.9, { y: CY });
            K.sounds.go(sfx);
            setState('playing');
          }
          break;
        case 'playing':
          stepPhysics(dt, true, true);
          if (state === 'playing') checkStall(dt);
          break;
        case 'goal':
          stepPhysics(dt, true, false);
          if (stateTime >= CFG.goalPause) {
            const winner = score.findIndex((s) => s >= CFG.winScore);
            if (winner !== -1) endMatch(winner);
            else {
              resetPositions(1 - lastScorer);
              setState('playing');
            }
          }
          break;
        case 'matchOver':
          confetti.update(dt);
          break;
        default:
          break;
      }

      // Øyne følger pucken
      for (const m of mallets) {
        const d = Math.hypot(puck.x - m.x, puck.y - m.y) || 1;
        K.updateEyes(m.eyes, (puck.x - m.x) / d, (puck.y - m.y) / d, dt);
        m.squash = Math.max(0, m.squash - dt * 3);
      }
      // Spor bak pucken når den går fort
      const sp = Math.hypot(puck.vx, puck.vy);
      if (state === 'playing' && sp > 700) puck.trail.push({ x: puck.x, y: puck.y, life: 0.15 });
      for (const t of puck.trail) t.life -= dt;
      while (puck.trail.length && puck.trail[0].life <= 0) puck.trail.shift();
      puck.spin += sp * dt * 0.004;
    }

    // =========================================================================
    // TEGNING
    // =========================================================================
    let tableCanvas = null;

    // Bordet er statisk, så det tegnes én gang.
    function getTable() {
      if (tableCanvas) return tableCanvas;
      tableCanvas = document.createElement('canvas');
      tableCanvas.width = W;
      tableCanvas.height = H;
      drawTable(tableCanvas.getContext('2d'), INFO, 1);
      return tableCanvas;
    }

    function render(ctx) {
      ctx.save();
      if (shake > 0.5) ctx.translate(K.rand(-shake, shake), K.rand(-shake, shake));
      ctx.drawImage(getTable(), 0, 0);

      // Puck: spor, skygge, selve pucken
      for (const t of puck.trail) {
        ctx.globalAlpha = (t.life / 0.15) * 0.35;
        ctx.fillStyle = '#5a6a80';
        ctx.beginPath();
        ctx.arc(t.x, t.y, PR * 0.9, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (state !== 'goal' || stateTime < 0.3) drawPuck(ctx, puck.x, puck.y, PR, puck.spin);

      for (const m of mallets) {
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.beginPath();
        ctx.ellipse(m.x + 6, m.y + MR * 0.75, MR * 0.9, MR * 0.38, 0, 0, TAU);
        ctx.fill();
        let mood = m.shotT > 0 ? 'push' : null;
        if (state === 'goal') mood = lastScorer === m.slot ? 'happy' : 'dizzy';
        K.drawBall(ctx, m.x, m.y, MR, INFO[m.slot], {
          lookX: m.eyes.lookX, lookY: m.eyes.lookY, blink: m.eyes.blink > 0,
          squash: m.squash, glow: m.shotT > 0, mood,
        });
        if (state === 'playing' && m.shotCd > 0) {
          ctx.strokeStyle = 'rgba(255,255,255,0.6)';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(m.x, m.y, MR + 12, -Math.PI / 2, -Math.PI / 2 + (1 - m.shotCd / CFG.shotCooldown) * TAU);
          ctx.stroke();
        }
      }
      particles.draw(ctx);
      ctx.restore();

      if (state !== 'idle') {
        K.drawScoreboard(ctx, {
          cx: W / 2, y: 22, players: [INFO[0], INFO[1]], score, winScore: CFG.winScore,
          label: `${score[0]} – ${score[1]}`, sublabel: `først til ${CFG.winScore}`,
        });
      }
      if (state === 'countdown') K.drawCountdown(ctx, countdown.left, CX, CY, 'Airhockey');
      banners.draw(ctx, W / 2);
      if (state === 'matchOver') {
        K.drawWinnerScreen(ctx, {
          W, H, info: INFO[matchWinner], scoreText: `${score[matchWinner]} – ${score[1 - matchWinner]}`,
          stateTime, time, confetti,
        });
      }
    }

    return {
      startMatch() {
        score = [0, 0];
        matchWinner = null;
        lastScorer = null;
        confetti.clear();
        particles.clear();
        banners.clear();
        resetPositions(null);
        mallets.forEach((m) => { m.shotCd = 0; });
        countdown.start();
        setState('countdown');
      },
      update,
      render,
      onInput,
      debug: () => ({ state, score, mallets, puck, matchWinner, CFG }),
    };
  }

  // ---------- Tegnefunksjoner (brukes også av miniatyrbildet) ----------
  // s = skala (1 = fullt bord på 1920x1080)
  function drawTable(g, INFO, s) {
    const L = CFG.left * s;
    const R = CFG.right * s;
    const T = CFG.top * s;
    const B = CFG.bottom * s;
    const cx = CX * s;
    const cy = CY * s;
    const gh = CFG.goalHalf * s;
    const W = 1920 * s;
    const H = 1080 * s;

    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#13152b');
    bg.addColorStop(1, '#0a0b18');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    // Vantet (rammen)
    const rail = 30 * s;
    g.fillStyle = '#c9d4e2';
    K.roundRect(g, L - rail, T - rail, R - L + rail * 2, B - T + rail * 2, 50 * s);
    g.fill();
    g.fillStyle = '#8796ab';
    K.roundRect(g, L - rail * 0.45, T - rail * 0.45, R - L + rail * 0.9, B - T + rail * 0.9, 34 * s);
    g.fill();

    // Målene (mørke åpninger i vantet)
    g.fillStyle = '#0d0f1e';
    g.fillRect(L - rail - 6 * s, cy - gh, rail + 8 * s, gh * 2);
    g.fillRect(R - 2 * s, cy - gh, rail + 8 * s, gh * 2);

    // Isflaten
    const ice = g.createRadialGradient(cx, cy, 50 * s, cx, cy, 900 * s);
    ice.addColorStop(0, '#f4faff');
    ice.addColorStop(1, '#cfe3f7');
    g.fillStyle = ice;
    K.roundRect(g, L, T, R - L, B - T, 26 * s);
    g.fill();

    // Lufthull
    g.fillStyle = 'rgba(80,110,150,0.16)';
    for (let y = T + 30 * s; y < B; y += 40 * s) {
      for (let x = L + 30 * s; x < R; x += 40 * s) {
        g.beginPath();
        g.arc(x, y, 2.4 * s, 0, TAU);
        g.fill();
      }
    }

    // Målfelt i spillerfargene
    for (const [side, info] of [[-1, INFO[0]], [1, INFO[1]]]) {
      const x = side < 0 ? L : R;
      g.fillStyle = info.color + '33';
      g.beginPath();
      g.arc(x, cy, 190 * s, side < 0 ? -Math.PI / 2 : Math.PI / 2, side < 0 ? Math.PI / 2 : Math.PI * 1.5);
      g.fill();
      g.strokeStyle = info.color + 'aa';
      g.lineWidth = 6 * s;
      g.stroke();
    }

    // Midtlinje og midtsirkel
    g.strokeStyle = 'rgba(120,140,170,0.7)';
    g.lineWidth = 8 * s;
    g.beginPath();
    g.moveTo(cx, T);
    g.lineTo(cx, B);
    g.stroke();
    g.beginPath();
    g.arc(cx, cy, 120 * s, 0, TAU);
    g.stroke();
    g.fillStyle = 'rgba(120,140,170,0.7)';
    g.beginPath();
    g.arc(cx, cy, 14 * s, 0, TAU);
    g.fill();
  }

  function drawPuck(ctx, x, y, r, spin) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(x + 5, y + r * 0.6, r, r * 0.5, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#1c1f2b';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#4a5068';
    ctx.lineWidth = r * 0.18;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.78, 0, TAU);
    ctx.stroke();
    // Lite merke som viser at pucken spinner
    ctx.fillStyle = '#ffcf4a';
    ctx.beginPath();
    ctx.arc(x + Math.cos(spin) * r * 0.45, y + Math.sin(spin) * r * 0.45, r * 0.13, 0, TAU);
    ctx.fill();
  }

  function thumbnail(ctx, w, h, players) {
    const s = w / 1920;
    drawTable(ctx, players, s);
    K.drawBall(ctx, (CFG.left + 260) * s, (CY + 40) * s, CFG.malletR * s * 1.4, players[0], { lookX: 1, mood: 'push' });
    K.drawBall(ctx, (CFG.right - 300) * s, (CY - 90) * s, CFG.malletR * s * 1.4, players[1], { lookX: -1, lookY: 0.3 });
    drawPuck(ctx, (CX - 180) * s, (CY - 10) * s, CFG.puckR * s * 1.4, 0.5);
  }

  root.TVGames = root.TVGames || {};
  root.TVGames.airhockey = {
    id: 'airhockey',
    title: 'Airhockey',
    tagline: 'Skyt pucken forbi motstanderen!',
    minPlayers: 2,
    maxPlayers: 2,
    accent: '#8ae8ff',
    howTo: [
      '🕹️ Joystick: styr køllen på din halvdel',
      '💨 SKUDD: kort, kraftig rykk (lader i 1 s)',
      '🥅 Rød forsvarer venstre mål, blå høyre mål',
      '🏆 Først til 5 mål',
    ],
    config: CFG,
    thumbnail,
    create,
  };
})(typeof window !== 'undefined' ? window : globalThis);
