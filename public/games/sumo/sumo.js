// =============================================================================
// Sumo Arena – dytt motstanderen ut av den runde plattformen.
//
// Spillet kjører i TV-nettleseren. Portalen (tv/portal.js) kaller:
//   update(dt)   60 ganger i sekundet (fast tidssteg) – fysikk og regler
//   render(ctx)  hver skjermoppdatering – tegner alt på canvas (1920x1080)
//   onInput()    når en mobil sender joystick eller knappetrykk
//
// Filen fungerer også i Node (uten tegning), slik at fysikken kan testes
// automatisk – se test/sumo-logic.js.
// =============================================================================
(function (root) {
  'use strict';

  const K = root.GameKit;
  const { TAU, clamp } = K;

  // ---------- Innstillinger (lett å justere for å endre spillfølelsen) ----------
  const CFG = {
    arenaX: 960,
    arenaY: 600,
    arenaRadius: 400,     // radius ved rundestart
    arenaMinRadius: 150,  // minste radius når plattformen krymper
    shrinkDelay: 15,      // sekunder før plattformen begynner å krympe
    shrinkSpeed: 9,       // piksler per sekund

    playerRadius: 46,
    startOffset: 210,     // avstand fra midten ved rundestart
    accel: 2300,          // akselerasjon ved full joystick (px/s²)
    maxSpeed: 470,        // makshastighet med joysticken (px/s)
    friction: 2.4,        // demping per sekund (høyere = stopper raskere)

    pushImpulse: 900,     // fart i dytt-retningen (px/s)
    pushActive: 0.28,     // hvor lenge dyttet er "aktivt" (sekunder)
    pushCooldown: 1.5,    // nedkjøling (sekunder)
    pushHitBonus: 520,    // ekstra fart til motstanderen ved treff med aktivt dytt
    restitution: 1.0,     // 1 = helt elastisk kollisjon

    fallTime: 0.9,        // hvor lenge fall-animasjonen varer
    countdown: 3,         // 3-2-1
    roundOverTime: 2.6,   // pause etter at noen har falt
    winScore: 3,          // først til 3 rundeseire
  };

  function create(host) {
    const W = host.width || 1920;
    const H = host.height || 1080;
    const INFO = host.players;
    const sfx = host.audio || K.silentAudio;
    const CX = CFG.arenaX;
    const CY = CFG.arenaY;
    const R = CFG.playerRadius;

    // ---------- Spilltilstand ----------
    // state: 'idle' (intro-skjermen) | 'countdown' | 'playing' | 'roundOver' | 'matchOver'
    let state = 'idle';
    let stateTime = 0;     // sekunder i nåværende tilstand
    let time = 0;
    let round = 0;
    let score = [0, 0];
    let roundWinner = null; // plassnummer, eller -1 ved uavgjort
    let matchWinner = null;
    let roundTime = 0;      // sekunder siden "KJØR!"
    let arenaR = CFG.arenaRadius;
    let shrinking = false;
    let shake = 0;
    let seq = 0;            // teller for unike ID-er (nedkjøling, vibrasjon)
    const banners = K.createBanners();
    const particles = K.createParticles();
    const confetti = K.createConfetti(W, H);
    const countdown = K.createCountdown(CFG.countdown, sfx);

    const players = [makePlayer(0), makePlayer(1)];
    resetRound(); // plasser kulene på startposisjonene med en gang

    function makePlayer(slot) {
      return {
        slot,
        x: 0, y: 0, vx: 0, vy: 0,
        sx: 0, sy: 0,            // joystick (-1..1)
        fx: slot === 0 ? 1 : -1, // retningen kula "ser" / sist beveget seg
        fy: 0,
        eyes: K.createEyes(),
        pushCd: 0,               // nedkjøling igjen (s)
        pushActive: 0,           // aktivt dytt igjen (s)
        pushHit: false,          // har dette dyttet allerede truffet?
        cooldownId: 0,
        readyFlash: 0,
        falling: false,
        fallT: 0,
        squash: 0,
        trail: [],
        buzz: null,
      };
    }

    function resetRound() {
      arenaR = CFG.arenaRadius;
      roundTime = 0;
      shrinking = false;
      roundWinner = null;
      players.forEach((p, i) => {
        const side = i === 0 ? -1 : 1;
        p.x = CX + side * CFG.startOffset;
        p.y = CY;
        p.vx = p.vy = 0;
        p.fx = -side; p.fy = 0;
        p.eyes.lookX = -side; p.eyes.lookY = 0;
        p.pushCd = 0;
        p.pushActive = 0;
        p.falling = false;
        p.fallT = 0;
        p.squash = 0;
        p.trail.length = 0;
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
      countdown.start();
      setState('countdown');
    }

    // ---------- Kontrollerstatus (sendes til mobilene via portalen) ----------
    function statusText(slot) {
      const p = players[slot];
      switch (state) {
        case 'countdown': return `Runde ${round} – gjør deg klar!`;
        case 'playing':
          if (p.falling) return 'Du falt ut!';
          return shrinking ? 'Plattformen krymper!' : 'KJØR! Dytt motstanderen ut!';
        case 'roundOver':
          if (roundWinner === -1) return 'Uavgjort – begge falt!';
          return roundWinner === slot ? 'Du vant runden! 🎉' : 'Du falt ut!';
        case 'matchOver':
          return matchWinner === slot ? 'DU VANT KAMPEN! 🏆' : `${INFO[1 - slot].name} vant kampen`;
        default: return '';
      }
    }

    function sendState(slot) {
      const p = players[slot];
      host.setControllerState(slot, {
        actionLabel: 'DYTT',
        status: statusText(slot),
        canAct: state === 'playing' && !p.falling,
        // Nedkjøling: mobilen bruker id-en for å se at det er et nytt dytt.
        cooldown: p.pushCd > 0
          ? { id: p.cooldownId, remainingMs: Math.round(p.pushCd * 1000), totalMs: CFG.pushCooldown * 1000 }
          : null,
        score: score.slice(),
        winScore: CFG.winScore,
        round,
        result: state === 'matchOver' ? (matchWinner === slot ? 'win' : 'lose') : null,
        buzz: p.buzz,
      });
    }

    function sendAll() {
      sendState(0);
      sendState(1);
    }

    function buzz(p, ms) {
      p.buzz = { id: ++seq, ms };
    }

    // ---------- Input ----------
    function onInput(slot, msg) {
      const p = players[slot];
      if (!p) return;
      if (msg.type === 'move') {
        p.sx = clamp(Number(msg.x) || 0, -1, 1);
        p.sy = clamp(Number(msg.y) || 0, -1, 1);
      } else if (msg.type === 'button' && msg.id === 'action' && msg.down) {
        tryPush(p);
      }
    }

    // DYTT: kraftig fart i joystick-retningen (eller bevegelsesretningen).
    function tryPush(p) {
      if (state !== 'playing' || p.falling || p.pushCd > 0) return;

      let dx = p.sx;
      let dy = p.sy;
      let m = Math.hypot(dx, dy);
      if (m < 0.2) {
        const sp = Math.hypot(p.vx, p.vy);
        if (sp > 30) { dx = p.vx; dy = p.vy; m = sp; } else { dx = p.fx; dy = p.fy; m = Math.hypot(dx, dy) || 1; }
      }
      dx /= m;
      dy /= m;

      // Behold litt av farten man hadde, men legg til et kraftig skudd fremover.
      p.vx = p.vx * 0.3 + dx * CFG.pushImpulse;
      p.vy = p.vy * 0.3 + dy * CFG.pushImpulse;
      p.fx = dx;
      p.fy = dy;
      p.pushActive = CFG.pushActive;
      p.pushHit = false;
      p.pushCd = CFG.pushCooldown;
      p.cooldownId = ++seq;
      p.squash = 0.6;

      K.sounds.whoosh(sfx);
      sfx.tone({ freq: 200, to: 90, dur: 0.16, type: 'sine', vol: 0.25 });
      sendState(p.slot);
    }

    // ---------- Fysikk ----------
    function stepPhysics(dt, inputEnabled) {
      for (const p of players) {
        if (p.falling) {
          // Kula faller: fortsetter å gli litt og krymper (se tegning).
          p.fallT += dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= Math.exp(-1.5 * dt);
          p.vy *= Math.exp(-1.5 * dt);
          continue;
        }

        // Joysticken gir akselerasjon.
        let ax = 0;
        let ay = 0;
        if (inputEnabled) {
          let sx = p.sx;
          let sy = p.sy;
          const m = Math.hypot(sx, sy);
          if (m > 1) { sx /= m; sy /= m; }
          ax = sx * CFG.accel;
          ay = sy * CFG.accel;
          if (m > 0.15) { p.fx = sx / Math.max(m, 0.001); p.fy = sy / Math.max(m, 0.001); }
        }

        const before = Math.hypot(p.vx, p.vy);
        p.vx += ax * dt;
        p.vy += ay * dt;

        // Makshastighet: joysticken kan ikke gi mer fart enn maxSpeed,
        // men fart fra dytt og kollisjoner får beholde seg (og dempes av friksjonen).
        const after = Math.hypot(p.vx, p.vy);
        if (after > CFG.maxSpeed && after > before) {
          const k = Math.max(CFG.maxSpeed, before) / after;
          p.vx *= k;
          p.vy *= k;
        }

        // Friksjon / demping (eksponentiell, så den er uavhengig av tidssteget).
        const friction = inputEnabled ? CFG.friction : CFG.friction * 2.5;
        const damp = Math.exp(-friction * dt);
        p.vx *= damp;
        p.vy *= damp;

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        // Tidtakere for dytt
        if (p.pushActive > 0) p.pushActive = Math.max(0, p.pushActive - dt);
        if (p.pushCd > 0) {
          p.pushCd -= dt;
          if (p.pushCd <= 0) {
            p.pushCd = 0;
            p.readyFlash = 0.35;
            sendState(p.slot); // fortell mobilen at dyttet er klart igjen
          }
        }
      }

      collide(players[0], players[1]);

      // Etter at runden er avgjort holdes vinneren trygt på plattformen.
      if (!inputEnabled) {
        for (const p of players) {
          if (p.falling) continue;
          const dx = p.x - CX;
          const dy = p.y - CY;
          const d = Math.hypot(dx, dy);
          const maxD = arenaR - R * 0.6;
          if (d > maxD) {
            p.x = CX + (dx / d) * maxD;
            p.y = CY + (dy / d) * maxD;
            p.vx *= 0.5;
            p.vy *= 0.5;
          }
        }
      }
    }

    // Elastisk kollisjon mellom to like tunge sirkler.
    function collide(a, b) {
      if (a.falling || b.falling) return;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minD = R * 2;
      if (dist >= minD || dist === 0) return;

      const nx = dx / dist; // normal fra a til b
      const ny = dy / dist;

      // 1) Skyv dem fra hverandre så de ikke overlapper.
      const overlap = minD - dist;
      a.x -= nx * overlap / 2;
      a.y -= ny * overlap / 2;
      b.x += nx * overlap / 2;
      b.y += ny * overlap / 2;

      // 2) Hvor fort nærmer de seg hverandre langs normalen?
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel >= 0) return; // de er allerede på vei fra hverandre

      // 3) Bytt fart langs normalen (lik masse, elastisk).
      const j = -(1 + CFG.restitution) * rel / 2;
      a.vx -= j * nx; a.vy -= j * ny;
      b.vx += j * nx; b.vy += j * ny;

      // 4) Dytter noen akkurat nå? Da får motstanderen ekstra kraft.
      let power = 0;
      if (a.pushActive > 0 && !a.pushHit) {
        b.vx += nx * CFG.pushHitBonus; b.vy += ny * CFG.pushHitBonus;
        a.vx -= nx * CFG.pushHitBonus * 0.15; a.vy -= ny * CFG.pushHitBonus * 0.15;
        a.pushHit = true;
        power += 1;
        buzz(b, 120);
      }
      if (b.pushActive > 0 && !b.pushHit) {
        a.vx -= nx * CFG.pushHitBonus; a.vy -= ny * CFG.pushHitBonus;
        b.vx += nx * CFG.pushHitBonus * 0.15; b.vy += ny * CFG.pushHitBonus * 0.15;
        b.pushHit = true;
        power += 1;
        buzz(a, 120);
      }
      if (power) sendAll();

      // Effekter: lyd, risting, gnister
      const impact = clamp(-rel / 900, 0, 1);
      const strength = Math.min(1, impact + power * 0.6);
      a.squash = Math.max(a.squash, 0.3 + strength * 0.5);
      b.squash = Math.max(b.squash, 0.3 + strength * 0.5);
      shake = Math.max(shake, 4 + strength * 18);
      particles.spawn(a.x + nx * R, a.y + ny * R, 6 + Math.round(strength * 18), power ? '#ffe680' : '#ffffff', 120 + strength * 380);
      sfx.tone({ freq: 150, to: 45, dur: 0.25, type: 'sine', vol: 0.18 + strength * 0.4 });
      sfx.noise({ filter: 'lowpass', freq: 1200, dur: 0.09, vol: 0.12 + strength * 0.3 });
      if (power) sfx.tone({ freq: 95, to: 40, dur: 0.35, type: 'triangle', vol: 0.4 });
    }

    // ---------- Fall og runde-slutt ----------
    function checkFalls() {
      // En kule faller når MIDTEN er utenfor kanten.
      const out = players.filter((p) => !p.falling && Math.hypot(p.x - CX, p.y - CY) > arenaR);
      if (!out.length) return;

      for (const p of out) {
        p.falling = true;
        p.fallT = 0;
        p.pushActive = 0;
        buzz(p, 400);
        particles.spawn(p.x, p.y, 20, '#e8cf9a', 260);
      }

      if (out.length === players.length) {
        roundWinner = -1;
        banners.add('UAVGJORT!', '#ffffff', CFG.roundOverTime, { y: CY });
      } else {
        roundWinner = players.find((p) => !p.falling).slot;
        score[roundWinner]++;
        const info = INFO[roundWinner];
        banners.add(`${K.label(info)} VINNER RUNDEN!`, info.light, CFG.roundOverTime, { y: CY });
        K.sounds.roundWin(sfx, 0.55);
      }

      // Fallelyd: synkende "fløyte" og et dunk
      sfx.tone({ freq: 720, to: 70, dur: 0.95, type: 'triangle', vol: 0.3 });
      sfx.noise({ filter: 'lowpass', freq: 300, dur: 0.4, vol: 0.4, delay: 0.85 });
      setState('roundOver');
    }

    function endMatch(winner) {
      matchWinner = winner;
      banners.clear();
      confetti.start(['#ffcf4a', '#ffffff', INFO[0].color, INFO[1].color, '#7dff9a', '#ff8ad8']);
      K.sounds.fanfare(sfx);
      setState('matchOver');
      host.matchOver(winner);
    }

    // ---------- Hovedoppdatering (60 Hz) ----------
    function update(dt) {
      time += dt;
      stateTime += dt;
      shake = Math.max(0, shake - dt * 45);
      banners.update(dt);
      particles.update(dt);

      switch (state) {
        case 'countdown':
          if (countdown.update(dt)) {
            banners.add('KJØR!', '#ffcf4a', 0.9, { y: CY });
            K.sounds.go(sfx);
            setState('playing');
          }
          break;

        case 'playing':
          roundTime += dt;
          // Etter ca. 15 sekunder krymper plattformen sakte.
          if (roundTime > CFG.shrinkDelay) {
            if (!shrinking) {
              shrinking = true;
              banners.add('PLATTFORMEN KRYMPER!', '#ff7a5c', 2.2, { y: 230, size: 72 });
              sfx.noise({ filter: 'lowpass', freq: 220, dur: 1.4, vol: 0.35, attack: 0.2 });
              sfx.tone({ freq: 110, to: 70, dur: 0.8, type: 'sawtooth', vol: 0.08 });
              sendAll();
            }
            arenaR = Math.max(CFG.arenaMinRadius, arenaR - CFG.shrinkSpeed * dt);
          }
          stepPhysics(dt, true);
          checkFalls();
          break;

        case 'roundOver':
          stepPhysics(dt, false);
          if (stateTime >= CFG.roundOverTime) {
            const winner = score.findIndex((s) => s >= CFG.winScore);
            if (winner !== -1) endMatch(winner);
            else nextRound();
          }
          break;

        case 'matchOver':
          stepPhysics(dt, false);
          confetti.update(dt);
          break;

        default: // 'idle' – bare øyne og pust
          break;
      }

      for (const p of players) updateCosmetics(p, dt);
    }

    // Øyne, "squash" og dytt-strek.
    function updateCosmetics(p, dt) {
      const other = players[1 - p.slot];
      let tx;
      let ty;
      const stick = Math.hypot(p.sx, p.sy);
      const speed = Math.hypot(p.vx, p.vy);
      if (state === 'idle') {
        tx = Math.cos(time * 0.7 + p.slot * 2) * 0.8;
        ty = Math.sin(time * 1.1 + p.slot) * 0.5;
      } else if (stick > 0.15) { tx = p.sx / stick; ty = p.sy / stick; }
      else if (speed > 60) { tx = p.vx / speed; ty = p.vy / speed; }
      else {
        const d = Math.hypot(other.x - p.x, other.y - p.y) || 1;
        tx = (other.x - p.x) / d;
        ty = (other.y - p.y) / d;
      }
      K.updateEyes(p.eyes, tx, ty, dt);
      p.squash = Math.max(0, p.squash - dt * 3);
      p.readyFlash = Math.max(0, p.readyFlash - dt);

      if (p.pushActive > 0) p.trail.push({ x: p.x, y: p.y, life: 0.3 });
      for (const t of p.trail) t.life -= dt;
      while (p.trail.length && p.trail[0].life <= 0) p.trail.shift();
    }

    // =========================================================================
    // TEGNING
    // =========================================================================
    let bgCanvas = null;

    // Bakgrunnen tegnes én gang til et eget canvas og gjenbrukes (raskere).
    function getBackground() {
      if (bgCanvas) return bgCanvas;
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = W;
      bgCanvas.height = H;
      const g = bgCanvas.getContext('2d');
      const grad = g.createRadialGradient(CX, CY, 100, CX, CY, 1200);
      grad.addColorStop(0, '#2b2b55');
      grad.addColorStop(0.6, '#17172f');
      grad.addColorStop(1, '#0b0b18');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = 'rgba(255,255,255,0.035)';
      g.lineWidth = 3;
      for (let r = 480; r < 1400; r += 70) {
        g.beginPath();
        g.arc(CX, CY, r, 0, TAU);
        g.stroke();
      }
      return bgCanvas;
    }

    function render(ctx, info) {
      ctx.save();
      ctx.drawImage(getBackground(), 0, 0);
      if (shake > 0.5) ctx.translate(K.rand(-shake, shake), K.rand(-shake, shake));

      // Kuler som faller tegnes UNDER plattformen, så de ser ut til å falle ned.
      for (const p of players) if (p.falling) drawPlayer(ctx, p, info);
      drawArena(ctx, CX, CY, arenaR, shrinking, time);
      for (const p of players) if (!p.falling) drawShadow(ctx, p);
      for (const p of players) drawTrail(ctx, p);
      for (const p of players) if (!p.falling) drawPlayer(ctx, p, info);
      particles.draw(ctx);
      ctx.restore();

      if (state !== 'idle') {
        K.drawScoreboard(ctx, {
          cx: W / 2, players: [INFO[0], INFO[1]], score, winScore: CFG.winScore,
          label: `RUNDE ${round}`, sublabel: `først til ${CFG.winScore}`,
        });
      }
      if (state === 'countdown') K.drawCountdown(ctx, countdown.left, CX, CY, `Runde ${round}`);
      banners.draw(ctx, W / 2);
      if (state === 'matchOver') {
        K.drawWinnerScreen(ctx, {
          W, H, info: INFO[matchWinner], scoreText: `${score[matchWinner]} – ${score[1 - matchWinner]}`,
          stateTime, time, confetti,
        });
      }
    }

    function drawShadow(ctx, p) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(p.x + 8, p.y + R * 0.72, R * 0.95, R * 0.42, 0, 0, TAU);
      ctx.fill();
    }

    // Strek bak kula mens dyttet er aktivt.
    function drawTrail(ctx, p) {
      const info = INFO[p.slot];
      for (const t of p.trail) {
        const a = t.life / 0.3;
        ctx.fillStyle = info.light;
        ctx.globalAlpha = a * 0.45;
        ctx.beginPath();
        ctx.arc(t.x, t.y, R * (0.4 + a * 0.6), 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function drawPlayer(ctx, p, info) {
      let scale = 1;
      let alpha = 1;
      if (p.falling) {
        const t = clamp(p.fallT / CFG.fallTime, 0, 1);
        scale = 1 - t * 0.85;
        alpha = 1 - t;
        if (alpha <= 0) return;
      }
      let y = p.y;
      if (state === 'idle') y += Math.sin((info ? info.time : time) * 2.2 + p.slot * 1.7) * 7;

      let mood = null;
      if (p.pushActive > 0) mood = 'push';
      if (p.falling) mood = 'dizzy';
      if ((state === 'roundOver' && roundWinner === p.slot) || (state === 'matchOver' && matchWinner === p.slot)) mood = 'happy';

      ctx.globalAlpha = alpha;
      K.drawBall(ctx, p.x, y, R * scale, INFO[p.slot], {
        lookX: p.eyes.lookX, lookY: p.eyes.lookY,
        blink: p.eyes.blink > 0,
        squash: p.squash,
        glow: p.pushActive > 0,
        mood,
      });
      ctx.globalAlpha = 1;

      // Ring som viser nedkjølingen til dyttet
      if (!p.falling && state === 'playing') {
        if (p.pushCd > 0) {
          const prog = 1 - p.pushCd / CFG.pushCooldown;
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R + 12, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
          ctx.stroke();
        } else if (p.readyFlash > 0) {
          ctx.strokeStyle = `rgba(255,255,255,${p.readyFlash / 0.35})`;
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.arc(p.x, p.y, R + 12 + (0.35 - p.readyFlash) * 40, 0, TAU);
          ctx.stroke();
        }
      }
    }

    // Offentlig API for portalen
    return {
      startMatch() {
        score = [0, 0];
        round = 0;
        matchWinner = null;
        confetti.clear();
        particles.clear();
        nextRound();
      },
      update,
      render,
      onInput,
      // Brukes bare av testene
      debug: () => ({ state, score, round, players, arenaR, roundWinner, matchWinner, CFG }),
    };
  }

  // Plattformen (brukes både i spillet og i miniatyrbildet i menyen).
  function drawArena(ctx, cx, cy, r, warn, time) {
    ctx.fillStyle = '#5b3a1f';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.075, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.075, r, 0, Math.PI);
    ctx.fill();

    const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
    grad.addColorStop(0, '#f6e3b4');
    grad.addColorStop(0.7, '#dcb97d');
    grad.addColorStop(1, '#bf9257');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();

    // Startstreker i midten
    const s = r / 400;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(cx - 96 * s, cy - 34 * s, 12 * s, 68 * s);
    ctx.fillRect(cx + 84 * s, cy - 34 * s, 12 * s, 68 * s);

    // Kantring (tau). Rødt pulserende lys når plattformen krymper.
    if (warn) {
      ctx.strokeStyle = `rgba(255, 70, 40, ${0.35 + 0.3 * Math.sin(time * 8)})`;
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 4, 0, TAU);
      ctx.stroke();
    }
    ctx.strokeStyle = '#8a6a3c';
    ctx.lineWidth = Math.max(4, 16 * s);
    ctx.beginPath();
    ctx.arc(cx, cy, r - 8 * s, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '#efe2c2';
    ctx.lineWidth = Math.max(2, 9 * s);
    ctx.beginPath();
    ctx.arc(cx, cy, r - 8 * s, 0, TAU);
    ctx.stroke();
  }

  // Miniatyrbilde til spillmenyen
  function thumbnail(ctx, w, h, players) {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.7);
    grad.addColorStop(0, '#2b2b55');
    grad.addColorStop(1, '#0b0b18');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const r = h * 0.4;
    drawArena(ctx, w / 2, h * 0.5, r, false, 0);
    K.drawBall(ctx, w / 2 - r * 0.28, h * 0.5, r * 0.2, players[0], { lookX: 1, mood: 'push' });
    K.drawBall(ctx, w / 2 + r * 0.32, h * 0.47, r * 0.2, players[1], { lookX: -1, lookY: -0.3 });
  }

  root.TVGames = root.TVGames || {};
  root.TVGames.sumo = {
    id: 'sumo',
    title: 'Sumo Arena',
    tagline: 'Dytt motstanderen ut av ringen!',
    minPlayers: 2,
    maxPlayers: 2,
    accent: '#ffcf4a',
    howTo: [
      '🕹️ Joystick: styr kula di',
      '💥 DYTT: kraftig fart fremover (lader i 1,5 s)',
      '⭕ Den som faller utenfor kanten, taper runden',
      '⚠️ Etter 15 sekunder krymper plattformen',
      '🏆 Først til 3 rundeseire',
    ],
    config: CFG,
    thumbnail,
    create,
  };
})(typeof window !== 'undefined' ? window : globalThis);
