// =============================================================================
// Lysløype – kjør en lysende strek og få motstanderen til å krasje.
//
// Spillerne kjører hele tiden fremover på et rutenett og legger igjen et spor.
// Joysticken svinger (opp/ned/venstre/høyre). Den som kjører inn i en vegg
// eller et spor (også sitt eget), krasjer. Sistemann igjen vinner runden.
// TURBO-knappen gir ekstra fart en kort stund.
//
// Spillet går i ruter (ikke piksler), så kollisjoner er helt nøyaktige.
// Testes i test/lysloype-logic.js.
// =============================================================================
(function (root) {
  'use strict';

  const K = root.GameKit;
  const { TAU, clamp } = K;

  const CFG = {
    cell: 24,             // størrelsen på én rute i piksler
    cols: 72,
    rows: 36,
    originX: 96,          // øverste venstre hjørne av banen
    originY: 172,

    speed: 11,            // ruter per sekund
    turboSpeed: 19,
    turboTime: 1.0,       // sekunder med turbo
    turboCooldown: 3.0,   // nedkjøling (regnes fra man trykker)
    stickThreshold: 0.45, // hvor langt joysticken må skyves for å svinge

    countdown: 3,
    roundOverTime: 2.6,
    winScore: 3,
  };

  const STARTS = [
    { x: 10, y: 18, dx: 1, dy: 0 },
    { x: 61, y: 17, dx: -1, dy: 0 },
    { x: 36, y: 4, dx: 0, dy: 1 },   // plass til flere spillere senere
    { x: 35, y: 31, dx: 0, dy: -1 },
  ];

  const px = (x) => CFG.originX + (x + 0.5) * CFG.cell;
  const py = (y) => CFG.originY + (y + 0.5) * CFG.cell;

  function create(host) {
    const W = host.width || 1920;
    const H = host.height || 1080;
    const INFO = host.players;
    const sfx = host.audio || K.silentAudio;
    const slots = host.slots || [0, 1];

    // state: 'idle' | 'countdown' | 'playing' | 'roundOver' | 'matchOver'
    let state = 'idle';
    let stateTime = 0;
    let time = 0;
    let round = 0;
    const score = [];
    let roundWinner = null;
    let matchWinner = null;
    let shake = 0;
    let seq = 0;
    const grid = new Uint8Array(CFG.cols * CFG.rows); // 0 = ledig, ellers plass + 1
    const banners = K.createBanners();
    const particles = K.createParticles();
    const confetti = K.createConfetti(W, H);
    const countdown = K.createCountdown(CFG.countdown, sfx);

    const players = slots.map((slot) => ({
      slot, x: 0, y: 0, dx: 1, dy: 0, queue: [], lastWant: null,
      alive: true, acc: 0, turboT: 0, turboCd: 0, cooldownId: 0,
      path: [], sx: 0, sy: 0, eyes: K.createEyes(), buzz: null,
    }));
    slots.forEach((s) => { score[s] = 0; });
    resetRound();

    function resetRound() {
      grid.fill(0);
      roundWinner = null;
      players.forEach((p, i) => {
        const st = STARTS[i];
        p.x = st.x; p.y = st.y; p.dx = st.dx; p.dy = st.dy;
        p.queue.length = 0;
        p.lastWant = null;
        p.alive = true;
        p.acc = 0;
        p.turboT = 0;
        p.turboCd = 0;
        p.path = [{ x: p.x, y: p.y }];
        p.eyes.lookX = p.dx; p.eyes.lookY = p.dy;
        grid[p.y * CFG.cols + p.x] = p.slot + 1;
      });
    }

    function setState(s) {
      state = s;
      stateTime = 0;
      sendAll();
    }

    function nextRound() {
      round++;
      resetRound();
      banners.clear();
      particles.clear();
      countdown.start();
      setState('countdown');
    }

    // ---------- Status til mobilene ----------
    function statusText(p) {
      switch (state) {
        case 'countdown': return `Runde ${round} – gjør deg klar!`;
        case 'playing': return p.alive ? 'Unngå veggene og sporene!' : 'Du krasjet! 💥';
        case 'roundOver':
          if (roundWinner === -1) return 'Begge krasjet!';
          return roundWinner === p.slot ? 'Du vant runden! 🎉' : 'Du krasjet! 💥';
        case 'matchOver': {
          if (matchWinner === p.slot) return 'DU VANT KAMPEN! 🏆';
          return `${INFO[matchWinner].name} vant kampen`;
        }
        default: return '';
      }
    }

    function sendState(p) {
      host.setControllerState(p.slot, {
        actionLabel: 'TURBO',
        status: statusText(p),
        canAct: state === 'playing' && p.alive,
        cooldown: p.turboCd > 0
          ? { id: p.cooldownId, remainingMs: Math.round(p.turboCd * 1000), totalMs: CFG.turboCooldown * 1000 }
          : null,
        score: slots.map((s) => score[s]),
        winScore: CFG.winScore,
        round,
        result: state === 'matchOver' ? (matchWinner === p.slot ? 'win' : 'lose') : null,
        buzz: p.buzz,
      });
    }
    function sendAll() { players.forEach(sendState); }

    const bySlot = (slot) => players.find((p) => p.slot === slot);

    // ---------- Input ----------
    function onInput(slot, msg) {
      const p = bySlot(slot);
      if (!p) return;
      if (msg.type === 'move') {
        p.sx = clamp(Number(msg.x) || 0, -1, 1);
        p.sy = clamp(Number(msg.y) || 0, -1, 1);
        readStick(p);
      } else if (msg.type === 'button' && msg.id === 'action' && msg.down) {
        tryTurbo(p);
      }
    }

    // Gjør joysticken om til én av fire retninger, og legg svingen i kø.
    function readStick(p) {
      const ax = Math.abs(p.sx);
      const ay = Math.abs(p.sy);
      if (Math.max(ax, ay) < CFG.stickThreshold) { p.lastWant = null; return; }
      // Nesten diagonalt: behold forrige retning, så svingene ikke "vibrerer".
      if (p.lastWant && Math.abs(ax - ay) < 0.15) return;
      const want = ax > ay ? [Math.sign(p.sx), 0] : [0, Math.sign(p.sy)];
      const key = want.join(',');
      if (key === p.lastWant) return;
      p.lastWant = key;
      queueTurn(p, want[0], want[1]);
    }

    // Svinger legges i en kort kø, så to raske svinger (en U-sving) begge blir med.
    function queueTurn(p, dx, dy) {
      const ref = p.queue.length ? p.queue[p.queue.length - 1] : { dx: p.dx, dy: p.dy };
      if (dx === ref.dx && dy === ref.dy) return;      // samme retning
      if (dx === -ref.dx && dy === -ref.dy) return;    // rett bakover er ikke lov
      if (p.queue.length < 3) p.queue.push({ dx, dy });
    }

    function tryTurbo(p) {
      if (state !== 'playing' || !p.alive || p.turboCd > 0) return;
      p.turboT = CFG.turboTime;
      p.turboCd = CFG.turboCooldown;
      p.cooldownId = ++seq;
      K.sounds.whoosh(sfx);
      sfx.tone({ freq: 300, to: 900, dur: 0.3, type: 'sawtooth', vol: 0.08 });
      sendState(p);
    }

    // ---------- Bevegelse og kollisjon ----------
    function applyTurn(p) {
      if (!p.queue.length) return;
      const d = p.queue.shift();
      if (d.dx === -p.dx && d.dy === -p.dy) return;
      if (d.dx === p.dx && d.dy === p.dy) return;
      p.path.push({ x: p.x, y: p.y }); // hjørne i sporet
      p.dx = d.dx;
      p.dy = d.dy;
      sfx.tone({ freq: 660, dur: 0.03, type: 'square', vol: 0.04 });
    }

    function blocked(x, y) {
      if (x < 0 || y < 0 || x >= CFG.cols || y >= CFG.rows) return true;
      return grid[y * CFG.cols + x] !== 0;
    }

    function stepMovement(dt) {
      for (const p of players) {
        if (!p.alive) continue;
        p.acc += (p.turboT > 0 ? CFG.turboSpeed : CFG.speed) * dt;
        if (p.turboT > 0) p.turboT = Math.max(0, p.turboT - dt);
        if (p.turboCd > 0) {
          p.turboCd -= dt;
          if (p.turboCd <= 0) { p.turboCd = 0; sendState(p); }
        }
      }

      // Flytt én rute om gangen. Alle som skal flytte i samme "runde" sjekkes
      // samtidig, slik at to som kjører inn i samme rute krasjer begge.
      for (let guard = 0; guard < 10; guard++) {
        const movers = players.filter((p) => p.alive && p.acc >= 1);
        if (!movers.length) break;
        const targets = movers.map((p) => {
          p.acc -= 1;
          applyTurn(p);
          return { p, x: p.x + p.dx, y: p.y + p.dy };
        });
        const crashed = new Set();
        for (const t of targets) if (blocked(t.x, t.y)) crashed.add(t.p);
        for (let i = 0; i < targets.length; i++) {
          for (let j = i + 1; j < targets.length; j++) {
            if (targets[i].x === targets[j].x && targets[i].y === targets[j].y) {
              crashed.add(targets[i].p);
              crashed.add(targets[j].p);
            }
          }
        }
        for (const t of targets) {
          if (crashed.has(t.p)) crash(t.p);
          else {
            t.p.x = t.x;
            t.p.y = t.y;
            grid[t.y * CFG.cols + t.x] = t.p.slot + 1;
          }
        }
      }
    }

    function crash(p) {
      p.alive = false;
      p.acc = 0;
      p.path.push({ x: p.x, y: p.y });
      p.buzz = { id: ++seq, ms: 400 };
      const info = INFO[p.slot];
      particles.spawn(px(p.x) + p.dx * CFG.cell * 0.5, py(p.y) + p.dy * CFG.cell * 0.5, 36, info.light, 520);
      particles.spawn(px(p.x), py(p.y), 14, '#ffffff', 300);
      shake = 18;
      K.sounds.crash(sfx);
    }

    function checkRoundEnd() {
      const alive = players.filter((p) => p.alive);
      if (alive.length > 1) return;
      if (alive.length === 1) {
        roundWinner = alive[0].slot;
        score[roundWinner]++;
        const info = INFO[roundWinner];
        banners.add(`${K.label(info)} VINNER RUNDEN!`, info.light, CFG.roundOverTime, { y: 600 });
        K.sounds.roundWin(sfx, 0.4);
      } else {
        roundWinner = -1;
        banners.add('BEGGE KRASJET!', '#ffffff', CFG.roundOverTime, { y: 600 });
      }
      setState('roundOver');
    }

    function endMatch(winner) {
      matchWinner = winner;
      banners.clear();
      confetti.start(['#ffcf4a', '#ffffff', INFO[slots[0]].color, INFO[slots[1]].color, '#7dff9a', '#c48aff']);
      K.sounds.fanfare(sfx);
      setState('matchOver');
      host.matchOver(winner);
    }

    // ---------- Hovedoppdatering ----------
    function update(dt) {
      time += dt;
      stateTime += dt;
      shake = Math.max(0, shake - dt * 45);
      banners.update(dt);
      particles.update(dt);

      switch (state) {
        case 'countdown':
          if (countdown.update(dt)) {
            banners.add('KJØR!', '#ffcf4a', 0.9, { y: 600 });
            K.sounds.go(sfx);
            setState('playing');
          }
          break;
        case 'playing':
          stepMovement(dt);
          checkRoundEnd();
          break;
        case 'roundOver':
          if (stateTime >= CFG.roundOverTime) {
            const winner = slots.find((s) => score[s] >= CFG.winScore);
            if (winner !== undefined) endMatch(winner);
            else nextRound();
          }
          break;
        case 'matchOver':
          confetti.update(dt);
          break;
        default:
          break;
      }
      for (const p of players) K.updateEyes(p.eyes, p.dx, p.dy, dt);
    }

    // =========================================================================
    // TEGNING
    // =========================================================================
    let bgCanvas = null;
    function getBackground() {
      if (bgCanvas) return bgCanvas;
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = W;
      bgCanvas.height = H;
      drawBoard(bgCanvas.getContext('2d'), 1);
      return bgCanvas;
    }

    // Hodet glir jevnt mellom rutene (bare utseende – logikken går rute for rute).
    function headPos(p) {
      const f = p.alive && state === 'playing' ? Math.min(p.acc, 1) : 0;
      return { x: px(p.x) + p.dx * f * CFG.cell, y: py(p.y) + p.dy * f * CFG.cell };
    }

    function render(ctx) {
      ctx.save();
      if (shake > 0.5) ctx.translate(K.rand(-shake, shake), K.rand(-shake, shake));
      ctx.drawImage(getBackground(), 0, 0);

      for (const p of players) {
        const head = headPos(p);
        drawTrail(ctx, p.path.map((c) => ({ x: px(c.x), y: py(c.y) })).concat([head]), INFO[p.slot], p.alive ? 1 : 0.45, CFG.cell);
      }
      for (const p of players) {
        const head = headPos(p);
        let mood = p.turboT > 0 ? 'push' : null;
        if (!p.alive) mood = 'dizzy';
        if ((state === 'roundOver' || state === 'matchOver') && roundWinner === p.slot) mood = 'happy';
        K.drawBall(ctx, head.x, head.y, CFG.cell * 0.85, INFO[p.slot], {
          lookX: p.eyes.lookX, lookY: p.eyes.lookY, blink: p.eyes.blink > 0, glow: p.turboT > 0 || state === 'idle', mood,
        });
      }
      particles.draw(ctx);
      ctx.restore();

      if (state !== 'idle') {
        K.drawScoreboard(ctx, {
          cx: W / 2, y: 22, players: [INFO[slots[0]], INFO[slots[1]]], score: [score[slots[0]], score[slots[1]]],
          winScore: CFG.winScore, label: `RUNDE ${round}`, sublabel: `først til ${CFG.winScore}`,
        });
      }
      if (state === 'countdown') K.drawCountdown(ctx, countdown.left, W / 2, 600, `Runde ${round}`);
      banners.draw(ctx, W / 2);
      if (state === 'matchOver') {
        const other = slots.find((s) => s !== matchWinner);
        K.drawWinnerScreen(ctx, {
          W, H, info: INFO[matchWinner], scoreText: `${score[matchWinner]} – ${score[other]}`,
          stateTime, time, confetti,
        });
      }
    }

    return {
      startMatch() {
        slots.forEach((s) => { score[s] = 0; });
        round = 0;
        matchWinner = null;
        confetti.clear();
        nextRound();
      },
      update,
      render,
      onInput,
      debug: () => ({ state, score, round, players, grid, roundWinner, matchWinner, CFG }),
    };
  }

  // ---------- Tegnefunksjoner (også brukt av miniatyrbildet) ----------
  function drawBoard(g, s) {
    const W = 1920 * s;
    const H = 1080 * s;
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#0b1030');
    grad.addColorStop(1, '#05061a');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);

    const x0 = CFG.originX * s;
    const y0 = CFG.originY * s;
    const c = CFG.cell * s;
    const w = CFG.cols * c;
    const h = CFG.rows * c;
    g.fillStyle = 'rgba(20, 30, 80, 0.5)';
    g.fillRect(x0, y0, w, h);
    g.strokeStyle = 'rgba(90, 140, 255, 0.12)';
    g.lineWidth = Math.max(1, s);
    g.beginPath();
    for (let i = 0; i <= CFG.cols; i++) { g.moveTo(x0 + i * c, y0); g.lineTo(x0 + i * c, y0 + h); }
    for (let j = 0; j <= CFG.rows; j++) { g.moveTo(x0, y0 + j * c); g.lineTo(x0 + w, y0 + j * c); }
    g.stroke();
    // Neonkant
    g.shadowColor = '#5ad1ff';
    g.shadowBlur = 24 * s;
    g.strokeStyle = '#5ad1ff';
    g.lineWidth = 6 * s;
    g.strokeRect(x0 - 3 * s, y0 - 3 * s, w + 6 * s, h + 6 * s);
    g.shadowBlur = 0;
  }

  function drawTrail(ctx, points, info, alpha, width) {
    if (points.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.shadowColor = info.light;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = info.color;
    ctx.lineWidth = width * 0.55;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = info.light;
    ctx.lineWidth = width * 0.18;
    ctx.stroke();
    ctx.restore();
  }

  function thumbnail(ctx, w, h, players) {
    const s = w / 1920;
    drawBoard(ctx, s);
    const P = (x, y) => ({ x: (CFG.originX + (x + 0.5) * CFG.cell) * s, y: (CFG.originY + (y + 0.5) * CFG.cell) * s });
    const width = CFG.cell * s * 1.6; // tykkere streker i det lille bildet
    drawTrail(ctx, [P(4, 18), P(30, 18), P(30, 8), P(46, 8)], players[0], 1, width);
    drawTrail(ctx, [P(68, 26), P(40, 26), P(40, 14), P(52, 14)], players[1], 1, width);
    const a = P(46, 8);
    const b = P(52, 14);
    K.drawBall(ctx, a.x, a.y, 30 * s * 1.6, players[0], { lookX: 1, glow: true });
    K.drawBall(ctx, b.x, b.y, 30 * s * 1.6, players[1], { lookX: 1, lookY: -0.3, glow: true });
  }

  root.TVGames = root.TVGames || {};
  root.TVGames.lysloype = {
    id: 'lysloype',
    title: 'Lysløype',
    tagline: 'Ikke krasj i sporene!',
    minPlayers: 2,
    maxPlayers: 2,
    accent: '#5ad1ff',
    howTo: [
      '🕹️ Joystick: sving opp, ned, venstre eller høyre',
      '⚡ TURBO: ekstra fart i 1 sekund (lader i 3 s)',
      '💥 Krasjer du i en vegg eller et spor, er du ute',
      '🏆 Sistemann igjen vinner runden – først til 3',
    ],
    config: CFG,
    thumbnail,
    create,
  };
})(typeof window !== 'undefined' ? window : globalThis);
