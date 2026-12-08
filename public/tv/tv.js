// =============================================================================
// tv.js – kobler portalen (portal.js) til nettverket og til skjermen.
//
//   Socket.IO  -> portal.setPlayers() / portal.input()
//   portal     -> socket ('tv:state' til mobilene, 'tv:kick')
//   portal     -> HTML-skjermene (start, meny, intro, pause, etter kampen)
//   requestAnimationFrame -> portal.frame() + tegning på canvas
//
// Selve logikken (hvem er leder, hvilken skjerm vises, pause osv.) ligger i
// portal.js. Her er det bare "ledninger" og utseende.
// =============================================================================
(function () {
  'use strict';

  const W = 1920;
  const H = 1080;
  const MAX_PLAYERS = 2;            // kan økes senere for spill med flere spillere
  const STORAGE_KEY = 'tvparty.tv';
  const PLAYERS = window.PLAYER_INFO;
  const Sfx = window.Sfx;
  // Spillene i den rekkefølgen de ble lastet i index.html
  const GAMES = Object.keys(window.TVGames).map((k) => window.TVGames[k]);

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const fsBtn = $('fullscreenBtn');

  // Navn kan inneholde hva som helst – gjør dem trygge før de settes inn som HTML.
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- Lagring (sessionStorage) – så en oppdatert TV-side får samme rom ----------
  function loadSaved() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; }
  }
  function save(data) {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* ignorer */ }
  }

  // ---------- Socket.IO + portalen ----------
  const socket = io();
  let room = null;

  const portal = window.createPortal({
    games: GAMES,
    maxPlayers: MAX_PLAYERS,
    playerInfo: PLAYERS,
    audio: Sfx,
    send(slot, state) {
      if (socket.connected) socket.emit('tv:state', { slot, state });
    },
    kick(slot) {
      socket.emit('tv:kick', { slot });
    },
    onChange: refreshUi,
  });

  socket.on('connect', () => {
    $('offline').classList.add('hidden');
    const saved = loadSaved();
    socket.emit('tv:create', { room: saved.room, hostToken: saved.hostToken, maxPlayers: MAX_PLAYERS }, (info) => {
      if (!info || !info.ok) {
        setTimeout(() => socket.disconnect().connect(), 2000);
        return;
      }
      const isNewRoom = !room || room.room !== info.room;
      room = info;
      save({ room: info.room, hostToken: info.hostToken });
      $('qr').src = info.qr;
      $('miniQr').src = info.qr;
      $('joinHost').textContent = info.joinHost;
      $('roomCode').textContent = info.room;
      $('miniCode').textContent = info.room;
      document.querySelector('#roomBadge b').textContent = info.room;

      if (isNewRoom) portal.resetRoom();
      portal.setPlayers(info.players);
      portal.resendAll();
    });
  });

  socket.on('disconnect', () => $('offline').classList.remove('hidden'));

  socket.on('room:closed', (msg) => {
    if (msg && msg.reason === 'replaced') {
      // Rommet er åpnet i en annen fane – denne fanen gir seg.
      socket.disconnect();
      $('offlineTitle').textContent = 'Kanalen er åpnet i en annen fane';
      $('offlineSub').textContent = 'Last inn siden på nytt for å starte et nytt rom her.';
      $('offline').classList.remove('hidden');
    }
  });

  socket.on('room:players', (list) => portal.setPlayers(list));
  socket.on('input', (msg) => portal.input(msg));

  // ---------- HTML-biter ----------
  function colorVars(slot) {
    const p = PLAYERS[slot];
    return `--pc:${p.color};--pd:${p.dark};--pl:${p.light};--pcs:${p.color}48`;
  }
  function avatarHtml(slot, isLeader) {
    return `<div class="avatar" style="${colorVars(slot)}">${isLeader ? '<span class="leader-crown">👑</span>' : ''}</div>`;
  }
  const leaderName = () => (portal.leader !== null ? portal.info(portal.leader).name : '');

  // Startskjermens spillerkort lages én gang.
  function buildSlots() {
    $('slots').innerHTML = '';
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.setAttribute('style', colorVars(i));
      el.innerHTML = '<div class="avatar-wrap"></div><div><div class="slot-name"></div><div class="slot-status"></div></div>';
      $('slots').appendChild(el);
    }
  }

  // Spillkortene i menyen, med miniatyrbilde tegnet av hvert spill.
  function buildCards() {
    const thumbPlayers = [0, 1].map((i) => Object.assign({}, PLAYERS[i]));
    $('cards').innerHTML = '';
    GAMES.forEach((g) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.setProperty('--accent', g.accent || '#ffcf4a');
      const c = document.createElement('canvas');
      c.width = 540;
      c.height = 304;
      try { g.thumbnail(c.getContext('2d'), c.width, c.height, thumbPlayers); } catch (e) { /* ingen miniatyr */ }
      card.appendChild(c);
      const body = document.createElement('div');
      body.className = 'card-body';
      body.innerHTML = `<div class="card-title">${esc(g.title)}</div>
        <div class="card-tag">${esc(g.tagline || '')}</div>
        <div class="card-players"></div>`;
      card.appendChild(body);
      const reason = document.createElement('div');
      reason.className = 'card-reason hidden';
      card.appendChild(reason);
      $('cards').appendChild(card);
    });
  }

  // Piller som viser hvem som har trykket KLAR / SPILL IGJEN.
  function readyPills() {
    const cur = portal.current;
    if (!cur) return '';
    return cur.slots.map((s) => {
      const p = portal.players[s];
      const r = portal.ready[s];
      const label = !p.connected ? 'frakoblet' : r ? 'klar ✓' : 'venter …';
      return `<div class="pill ${r ? 'ready' : ''}" style="${colorVars(s)}">${avatarHtml(s, s === portal.leader)}${esc(portal.info(s).name)}: ${label}</div>`;
    }).join('');
  }

  let introFor = null;

  // ---------- Oppdater skjermene ut fra portalens tilstand ----------
  function refreshUi() {
    const ph = portal.phase;
    const players = portal.players;
    const leader = portal.leader;
    const lname = esc(leaderName());

    $('startScreen').classList.toggle('hidden', ph !== 'start');
    $('menuScreen').classList.toggle('hidden', ph !== 'menu');
    $('introScreen').classList.toggle('hidden', ph !== 'intro');
    $('postgame').classList.toggle('hidden', ph !== 'postgame');
    $('roomBadge').classList.toggle('hidden', ph === 'start' || ph === 'menu');

    // --- Start ---
    if (ph === 'start') {
      [...$('slots').children].forEach((el, i) => {
        const p = players[i];
        el.classList.toggle('occupied', p.occupied);
        el.classList.toggle('offline', p.occupied && !p.connected);
        el.classList.toggle('named', p.connected && !!p.name);
        el.querySelector('.avatar-wrap').innerHTML = avatarHtml(i, p.occupied && leader === i);
        el.querySelector('.slot-name').textContent = p.name || PLAYERS[i].name;
        el.querySelector('.slot-status').textContent =
          !p.occupied ? 'Ledig – skann QR-koden'
            : !p.connected ? 'Frakoblet – venter …'
              : !p.name ? 'Skriver navn …'
                : leader === i ? 'Leder 👑' : 'Klar!';
      });
      const anyone = players.some((p) => p.connected);
      const unnamed = players.some((p) => p.connected && !p.name);
      $('startHelp').innerHTML = !anyone
        ? 'Skann QR-koden med mobilen for å bli med'
        : unnamed
          ? 'Skriv inn navnet ditt på mobilen'
          : `👑 <b>${lname}</b> trykker <b>START</b> på mobilen når alle er med`;
    }

    // --- Meny ---
    if (ph === 'menu') {
      $('menuSub').innerHTML = leader !== null
        ? `👑 <b>${lname}</b> velger spill på mobilen`
        : 'Venter på spillere …';
      [...$('cards').children].forEach((card, i) => {
        const g = GAMES[i];
        const a = portal.availability(g);
        card.classList.toggle('selected', i === portal.menuIndex);
        card.classList.toggle('disabled', !a.enabled);
        card.querySelector('.card-players').textContent = '👥 ' + portal.playersText(g);
        const reason = card.querySelector('.card-reason');
        reason.textContent = a.reason;
        reason.classList.toggle('hidden', a.enabled);
      });
      $('menuChips').innerHTML = players.filter((p) => p.occupied).map((p) => {
        const name = p.name ? esc(p.name) : 'Skriver navn …';
        return `<div class="chip ${p.connected ? '' : 'offline'}" style="${colorVars(p.slot)}">${avatarHtml(p.slot, p.slot === leader)}${name}</div>`;
      }).join('');
    }

    // --- Intro ---
    if (ph === 'intro' && portal.current) {
      const def = portal.current.def;
      if (introFor !== def) {
        introFor = def;
        $('introScreen').style.setProperty('--accent', def.accent || '#ffcf4a');
        $('introTitle').textContent = def.title;
        $('introTagline').textContent = def.tagline || '';
        $('introHowTo').innerHTML = (def.howTo || []).map((t) => `<li>${esc(t)}</li>`).join('');
      }
      $('introPills').innerHTML = readyPills();
      $('introHelp').innerHTML = `Alle trykker <b>KLAR</b> på mobilen · 👑 ${lname} kan gå tilbake til menyen`;
    } else {
      introFor = null;
    }

    // --- Etter kampen ---
    if (ph === 'postgame') {
      $('postHelp').innerHTML = `Trykk <b>SPILL IGJEN</b> på mobilen · 👑 ${lname} kan velge et annet spill`;
      $('postPills').innerHTML = readyPills();
    }

    // --- Pause ---
    const frozen = portal.frozen;
    $('pause').classList.toggle('hidden', !frozen);
    if (frozen) {
      if (portal.pausedFor !== null) {
        const who = portal.info(portal.pausedFor);
        $('pauseTitle').textContent = `Venter på ${who.name} …`;
        $('pauseTitle').style.color = who.light;
        $('pauseSub').textContent = room
          ? `Åpne kontrolleren på mobilen igjen (rom ${room.room})`
          : 'Åpne kontrolleren på mobilen igjen';
      } else {
        $('pauseTitle').textContent = `Fortsetter om ${Math.ceil(portal.resumeLeft)} …`;
        $('pauseTitle').style.color = '#fff';
        $('pauseSub').textContent = 'Gjør dere klare!';
      }
    }
  }

  // ---------- Bakgrunn når ingen spill er åpent ----------
  const bubbles = [];
  for (let i = 0; i < 18; i++) {
    bubbles.push({ x: Math.random() * W, y: Math.random() * H, r: 60 + Math.random() * 160, s: 10 + Math.random() * 25, c: i % 3 });
  }
  function drawBackground(t, dt) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1d1b44');
    g.addColorStop(1, '#0b0b1a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const colors = [PLAYERS[0].color, PLAYERS[1].color, '#ffcf4a'];
    for (const b of bubbles) {
      b.y -= b.s * dt;
      if (b.y < -b.r) { b.y = H + b.r; b.x = Math.random() * W; }
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = colors[b.c];
      ctx.beginPath();
      ctx.arc(b.x + Math.sin(t * 0.5 + b.r) * 30, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Hovedløkke ----------
  let lastTime = performance.now();
  function frame(now) {
    const dt = Math.min(0.25, (now - lastTime) / 1000);
    lastTime = now;
    portal.frame(dt);

    const cur = portal.current;
    if (cur) cur.game.render(ctx, { phase: portal.phase, time: now / 1000, frozen: portal.frozen });
    else drawBackground(now / 1000, dt);
    requestAnimationFrame(frame);
  }

  // ---------- Skalering til vinduet (16:9) ----------
  function fitStage() {
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
  window.addEventListener('resize', fitStage);

  // ---------- Fullskjerm ----------
  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function toggleFullscreen() {
    try {
      if (isFullscreen()) {
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } else {
        const el = document.documentElement;
        const req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) {
          const p = req.call(el);
          if (p && p.catch) p.catch(() => {});
        }
      }
    } catch (e) { /* fullskjerm ikke støttet */ }
  }
  fsBtn.addEventListener('click', toggleFullscreen);
  function onFsChange() {
    fsBtn.textContent = isFullscreen() ? '✕ Avslutt fullskjerm' : '⛶ Fullskjerm';
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);

  // Under spill blekner knappen når musen ikke er i bruk, så den ikke forstyrrer.
  // På start- og menyskjermen er den alltid synlig (en TV-fjernkontroll har ofte ingen mus).
  let lastMouseMove = Date.now();
  window.addEventListener('mousemove', () => {
    lastMouseMove = Date.now();
    fsBtn.classList.remove('faded');
  });
  setInterval(() => {
    const calm = portal.phase === 'start' || portal.phase === 'menu';
    fsBtn.classList.toggle('faded', !calm && Date.now() - lastMouseMove > 4000);
  }, 500);

  // ---------- Lyd må låses opp av et klikk / tastetrykk ----------
  function unlockAudio() {
    Sfx.unlock();
    setTimeout(() => $('soundHint').classList.toggle('hidden', Sfx.ready), 200);
  }
  window.addEventListener('pointerdown', unlockAudio);

  // Tastatur på TV-en/PC-en: piltaster i menyen, Enter = velg, Backspace = tilbake, F = fullskjerm.
  window.addEventListener('keydown', (e) => {
    unlockAudio();
    if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') portal.keyboard('prev');
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') portal.keyboard('next');
    else if (e.key === 'Enter') portal.keyboard('ok');
    else if (e.key === 'Backspace') portal.keyboard('back');
  });

  // ---------- Start ----------
  buildSlots();
  buildCards();
  fitStage();
  refreshUi();
  requestAnimationFrame(frame);
})();
