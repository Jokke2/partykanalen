// =============================================================================
// controller.js – mobilkontrolleren i Partykanalen.
//
// Mobilen viser det TV-en ber om (state.view):
//   'name'   skriv inn navnet ditt
//   'lobby'  venterom – lederen trykker START
//   'menu'   spillmenyen – lederen velger spill
//   'ready'  KLAR / SPILL IGJEN (lederen kan gå tilbake til menyen)
//   'play'   joystick (venstre) + handlingsknapp (høyre)
//
// - Kobler til rommet fra ?room=KODE med en spiller-ID lagret i localStorage,
//   slik at man får samme plass (og navn) tilbake etter dvale / nettbrudd.
// - Multitouch: hver berøring spores med sin egen identifier.
// - Joystick sendes maks 30 ganger i sekundet (bare ved endring),
//   knappetrykk sendes med en gang.
// - Kan testes på PC med WASD/piltaster + mellomrom.
// =============================================================================
(function () {
  'use strict';

  const SEND_INTERVAL_MS = 33;   // ca. 30 ganger i sekundet
  const DEADZONE = 0.08;         // små bevegelser rundt midten ignoreres
  const PLAYERS = window.PLAYER_INFO;
  const PARAMS = new URLSearchParams(location.search);
  // Valgfri "&p=2" gir en egen spiller-ID og eget navn – nyttig for å teste med to faner på samme PC.
  const PROFILE = (PARAMS.get('p') || '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  const ID_KEY = PROFILE ? 'tvparty.playerId.' + PROFILE : 'tvparty.playerId';
  const NAME_KEY = PROFILE ? 'tvparty.name.' + PROFILE : 'tvparty.name';
  const ROOM_KEY = 'tvparty.lastRoom';

  const $ = (id) => document.getElementById(id);
  const views = {
    name: $('nameView'), lobby: $('lobbyView'), menu: $('menuView'), play: $('playView'),
    ready: $('readyView'), join: $('joinView'), message: $('messageView'),
  };
  const stickZone = $('stickZone');
  const stickBase = $('stickBase');
  const stickKnob = $('stickKnob');
  const actionBtn = $('actionBtn');
  const actionFill = $('actionFill');

  // ---------- Lagring med try/catch (kan være blokkert, f.eks. i privat modus) ----------
  const memoryStore = {};
  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return memoryStore[key] || null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { memoryStore[key] = value; }
  }

  function makeId() {
    try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* eldre nettleser */ }
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  let playerId = storageGet(ID_KEY);
  if (!playerId) {
    playerId = makeId();
    storageSet(ID_KEY, playerId);
  }

  // ---------- Tilstand ----------
  let roomCode = (PARAMS.get('room') || '').toUpperCase().trim();
  let joined = false;      // har vi fått en plass?
  let mySlot = null;
  let hostConnected = true;
  let wantJoin = !!roomCode;
  let state = null;        // siste status fra TV-en
  let currentView = null;
  let editingName = false; // "Endre navn" er trykket

  // Joystick
  const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
  let stickRadius = 70;
  const keys = new Set();
  let lastSentX = 0;
  let lastSentY = 0;

  // Handlingsknapp
  let buttonTouchId = null;
  let buttonDown = false;
  let cooldownEnd = 0;
  let cooldownTotal = 1500;
  let lastCooldownId = null;
  let wasCooling = false;
  let lastBuzzId;

  // Meny
  let menuSel = 0;
  let lastMenuSelected = null;
  let menuGamesJson = '';

  // ---------- Socket.IO ----------
  const socket = io({ reconnectionDelay: 500, reconnectionDelayMax: 2000 });

  socket.on('connect', () => {
    if (wantJoin) join();
    else updateStatus();
  });

  socket.on('disconnect', () => {
    joined = false;
    releaseAll();
    updateStatus();
  });

  function join() {
    if (!roomCode) return showJoin();
    wantJoin = true;
    updateStatus();
    const name = storageGet(NAME_KEY) || '';
    socket.timeout(5000).emit('ctrl:join', { room: roomCode, playerId, name }, (err, res) => {
      if (err) {
        // Ikke svar i tide – prøv igjen hvis vi fortsatt er tilkoblet.
        if (socket.connected) setTimeout(join, 1000);
        return;
      }
      if (!res.ok) return handleJoinError(res);

      joined = true;
      mySlot = res.slot;
      hostConnected = res.hostConnected;
      storageSet(ROOM_KEY, roomCode);
      // Oppdater adressen, så en ny innlasting havner i samme rom.
      try { history.replaceState(null, '', '/c?room=' + roomCode + (PROFILE ? '&p=' + PROFILE : '')); } catch (e) { /* ignorer */ }
      $('manifestLink').href = '/c/manifest.webmanifest?room=' + roomCode;
      applyPlayerColor();
      render();
    });
  }

  function handleJoinError(res) {
    joined = false;
    wantJoin = false;
    if (res.error === 'full') {
      showMessage('Rommet er fullt',
        `Det er allerede ${res.maxPlayers || 2} spillere i rom ${roomCode}. Vent til en plass blir ledig, og prøv igjen.`,
        'Prøv igjen', () => { wantJoin = true; join(); });
    } else if (res.error === 'no-room') {
      showMessage(`Fant ikke rom ${roomCode}`,
        'Sjekk romkoden på TV-en, eller skann QR-koden på nytt.',
        'Skriv inn romkode', showJoin);
    } else {
      showJoin('Ugyldig romkode – den skal være 4 bokstaver.');
    }
  }

  socket.on('state', (s) => {
    state = s;
    render();
  });

  socket.on('room:host', (msg) => {
    hostConnected = !!msg.connected;
    updateStatus();
  });

  socket.on('room:closed', () => {
    joined = false;
    wantJoin = false;
    state = null;
    showMessage('Rommet er stengt', 'TV-en har avsluttet. Skann QR-koden på TV-en for å bli med igjen.',
      'Skriv inn romkode', showJoin);
  });

  socket.on('ctrl:kicked', () => {
    joined = false;
    wantJoin = false;
    state = null;
    showMessage('Du ble koblet fra', 'Plassen ble frigjort fordi du var borte en stund.',
      'Bli med igjen', () => { wantJoin = true; join(); });
  });

  socket.on('ctrl:replaced', () => {
    joined = false;
    wantJoin = false;
    showMessage('Åpnet et annet sted', 'Kontrolleren din er åpnet i en annen fane eller app.',
      'Bruk denne i stedet', () => {
        wantJoin = true;
        if (socket.connected) join(); else socket.connect();
      });
  });

  // Sender en "knapp" til TV-en: { id, value }
  function sendButton(id, value) {
    if (joined) socket.emit('ctrl:button', { id, down: true, value });
  }

  // ---------- Visninger ----------
  function setView(name) {
    if (currentView === name) return;
    currentView = name;
    for (const key of Object.keys(views)) views[key].classList.toggle('hidden', key !== name);
    // "Snu telefonen" gjelder bare når man spiller, ikke når man skriver navn eller velger spill.
    document.body.classList.toggle('needs-landscape', name === 'play' || name === 'ready');
    if (name !== 'play') releaseAll();
    if (name === 'play') measureStick();
  }

  function showJoin(error) {
    joined = false;
    wantJoin = false;
    $('roomInput').value = roomCode || storageGet(ROOM_KEY) || '';
    $('joinError').textContent = error || '';
    resetPlayerColor();
    setView('join');
    updateStatus();
  }

  let msgAction = null;
  function showMessage(title, text, buttonLabel, action) {
    $('msgTitle').textContent = title;
    $('msgText').textContent = text;
    $('msgBtn').textContent = buttonLabel || '';
    $('msgBtn').classList.toggle('hidden', !buttonLabel);
    msgAction = action;
    resetPlayerColor();
    setView('message');
    updateStatus();
  }

  function applyPlayerColor() {
    const info = PLAYERS[mySlot] || PLAYERS[0];
    const root = document.documentElement.style;
    root.setProperty('--pc', info.color);
    root.setProperty('--pd', info.dark);
    root.setProperty('--pl', info.light);
    document.querySelector('meta[name="theme-color"]').content = info.color;
  }

  function resetPlayerColor() {
    const root = document.documentElement.style;
    root.removeProperty('--pc');
    root.removeProperty('--pd');
    root.removeProperty('--pl');
    $('who').textContent = 'PARTYKANALEN';
  }

  function myName() {
    return (state && state.name) || storageGet(NAME_KEY) || (PLAYERS[mySlot] ? PLAYERS[mySlot].name : '');
  }

  // Øverste linje: tilkoblingsstatus
  function updateStatus() {
    let text;
    if (!socket.connected) text = wantJoin || joined ? 'Kobler til på nytt …' : 'Kobler til serveren …';
    else if (!joined) text = wantJoin ? 'Kobler til rommet …' : '';
    else if (!hostConnected) text = 'TV-en er frakoblet – venter …';
    else text = `Tilkoblet som ${PLAYERS[mySlot].name}${state && state.leader ? ' · leder 👑' : ''}`;
    $('conn').textContent = text;
  }

  // Tegner hele kontrolleren ut fra siste status fra TV-en.
  function render() {
    updateStatus();
    if (!joined) return;
    if (!state) {
      setView('lobby');
      $('lobbyTitle').textContent = 'Kobler til …';
      $('lobbyText').textContent = 'Venter på TV-en';
      $('statusLine').textContent = '';
      return;
    }

    const g = state.game || {};
    const leader = !!state.leader;
    $('who').textContent = (leader ? '👑 ' : '') + (myName() || '').toUpperCase();

    let view = state.view;
    if (editingName && (view === 'lobby' || view === 'menu')) view = 'name';
    if (view === 'name' && currentView !== 'name') {
      $('nameInput').value = storageGet(NAME_KEY) || state.name || '';
      $('nameError').textContent = '';
    }
    setView(view);
    $('statusLine').textContent = state.notice || g.status || '';

    // Poeng (rekkefølge: spiller 1 – spiller 2)
    $('score').textContent = Array.isArray(g.score) && (state.phase === 'game' || state.phase === 'postgame') ? g.score.join(' – ') : '';
    $('menuBtn').classList.toggle('hidden', !(view === 'play' && state.canExit));

    if (view === 'lobby') renderLobby(leader);
    if (view === 'menu') renderMenu(leader);
    if (view === 'ready') renderReady(g);
    if (view === 'play') renderPlay(g);

    // Vibrasjon (fungerer på Android, ignoreres på iPhone)
    if (g.buzz && lastBuzzId !== undefined && g.buzz.id !== lastBuzzId) vibrate(g.buzz.ms);
    lastBuzzId = g.buzz ? g.buzz.id : null;
  }

  function renderLobby(leader) {
    $('lobbyTitle').textContent = `Hei, ${myName()}! 👋`;
    $('startBtn').classList.toggle('hidden', !leader);
    $('startBtn').disabled = !state.canStart;
    $('lobbyText').textContent = leader
      ? (state.canStart ? 'Du er leder 👑 Trykk START når alle er med.' : 'Du er leder 👑 Venter på at alle skriver navn …')
      : `${state.leaderName} er leder og starter når alle er med.`;
  }

  function renderMenu(leader) {
    const m = state.menu;
    if (!m) return;
    const json = JSON.stringify(m.games);
    if (json !== menuGamesJson) {
      menuGamesJson = json;
      $('gameList').innerHTML = '';
      m.games.forEach((game, i) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'game-item';
        el.innerHTML = '<span class="t"></span><span class="s"></span>';
        el.querySelector('.t').textContent = game.title;
        el.querySelector('.s').textContent = game.enabled ? `${game.tagline} · ${game.players}` : game.reason;
        onPress(el, () => {
          if (!state || !state.leader) return;
          menuSel = i;
          sendButton('menu-select', i);
          renderMenu(true);
        });
        $('gameList').appendChild(el);
      });
    }
    // Lederen styrer valget lokalt (raskt), de andre følger TV-en.
    if (m.selected !== lastMenuSelected) {
      lastMenuSelected = m.selected;
      menuSel = m.selected;
    }
    if (!leader) menuSel = m.selected;
    [...$('gameList').children].forEach((el, i) => {
      el.classList.toggle('selected', i === menuSel);
      el.classList.toggle('disabled', !m.games[i].enabled);
    });
    const sel = m.games[menuSel] || m.games[0];
    $('menuPick').textContent = sel ? sel.title : '';
    $('menuReason').textContent = sel && !sel.enabled ? sel.reason : leader ? '' : `${state.leaderName} velger …`;
    $('playBtn').classList.toggle('hidden', !leader);
    $('playBtn').disabled = !(sel && sel.enabled);
    $('menuBackBtn').classList.toggle('hidden', !leader);
  }

  function renderReady(g) {
    const readyBtn = $('readyBtn');
    readyBtn.textContent = state.ready ? `${state.readyLabel} ✓` : state.readyLabel;
    readyBtn.classList.toggle('is-ready', !!state.ready);
    $('readyTitle').textContent = state.phase === 'intro' ? state.gameTitle || '' : '';
    $('resultText').textContent = state.phase === 'postgame' ? (g.status || '') : '';
    $('readyHint').textContent = state.ready ? 'Trykk igjen for å angre' : '';
    $('backBtn').classList.toggle('hidden', !state.canBack);
  }

  function renderPlay(g) {
    $('actionLabel').textContent = g.actionLabel || 'TRYKK';
    actionBtn.classList.toggle('disabled', !g.canAct || state.paused);

    // Nedkjøling: ny id = nytt trykk. null = klar igjen.
    if (g.cooldown) {
      if (g.cooldown.id !== lastCooldownId) {
        lastCooldownId = g.cooldown.id;
        cooldownTotal = g.cooldown.totalMs || 1500;
        cooldownEnd = performance.now() + g.cooldown.remainingMs;
      }
    } else {
      cooldownEnd = 0;
    }
  }

  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ikke støttet */ }
  }

  // ---------- Knapper ----------
  // Reagerer på touchstart for rask respons, og på click for mus.
  function onPress(el, fn) {
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (!el.disabled) fn();
    }, { passive: false });
    el.addEventListener('click', () => { if (!el.disabled) fn(); });
  }

  onPress($('readyBtn'), () => sendButton('ready'));
  onPress($('startBtn'), () => sendButton('start'));
  onPress($('playBtn'), () => sendButton('menu-confirm', menuSel));
  onPress($('menuBackBtn'), () => sendButton('back'));
  onPress($('backBtn'), () => sendButton('back'));
  onPress($('msgBtn'), () => { if (msgAction) msgAction(); });

  function startRename() {
    editingName = true;
    render();
    setTimeout(() => $('nameInput').focus(), 50);
  }
  onPress($('renameBtn'), startRename);
  onPress($('menuRenameBtn'), startRename);

  // "Meny"-knappen under spillet (bare lederen): trykk to ganger for å avslutte.
  let exitArmed = null;
  onPress($('menuBtn'), () => {
    const btn = $('menuBtn');
    if (exitArmed) {
      clearTimeout(exitArmed);
      exitArmed = null;
      btn.classList.remove('confirm');
      btn.textContent = '☰ Meny';
      sendButton('exit');
    } else {
      btn.classList.add('confirm');
      btn.textContent = 'Avslutte? Trykk igjen';
      exitArmed = setTimeout(() => {
        exitArmed = null;
        btn.classList.remove('confirm');
        btn.textContent = '☰ Meny';
      }, 3000);
    }
  });

  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('nameInput').value.replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
    if (!name) {
      $('nameError').textContent = 'Skriv inn et navn først.';
      return;
    }
    storageSet(NAME_KEY, name);
    $('nameInput').blur();
    editingName = false;
    socket.emit('ctrl:profile', { name });
    render();
  });

  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('roomInput').value.toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) {
      $('joinError').textContent = 'Romkoden skal være 4 bokstaver.';
      return;
    }
    roomCode = code;
    $('roomInput').blur();
    wantJoin = true;
    if (socket.connected) join(); else socket.connect();
  });

  // ---------- Berøring i spillvisningen (multitouch) ----------
  function measureStick() {
    // Joystickens radius tilpasses skjermstørrelsen.
    stickRadius = Math.max(45, Math.min(window.innerHeight * 0.2, 90));
    stickBase.style.setProperty('--stick-size', stickRadius * 2 + 'px');
  }

  function onTouchStart(e) {
    requestWakeLock();
    if (currentView !== 'play') return; // la vanlige knapper/felt virke
    if (e.target === $('menuBtn')) return;
    e.preventDefault();
    const half = window.innerWidth / 2;
    for (const t of e.changedTouches) {
      if (t.clientX < half) {
        if (stick.id === null) startStick(t.identifier, t.clientX, t.clientY);
      } else if (buttonTouchId === null) {
        buttonTouchId = t.identifier;
        pressButton();
      }
    }
  }

  function onTouchMove(e) {
    // Ingen scrolling eller "sprett" – bortsett fra i tekstfeltene.
    if (e.target.tagName !== 'INPUT') e.preventDefault();
    if (stick.id === null) return;
    for (const t of e.changedTouches) {
      if (t.identifier === stick.id) moveStick(t.clientX, t.clientY);
    }
  }

  function onTouchEnd(e) {
    firstInteraction(); // fullskjerm må startes på touchend (krav i Chrome på Android)
    if (currentView === 'play' && e.target !== $('menuBtn')) e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === stick.id) endStick();
      if (t.identifier === buttonTouchId) {
        buttonTouchId = null;
        releaseButton();
      }
    }
  }

  document.addEventListener('touchstart', onTouchStart, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('touchend', onTouchEnd, { passive: false });
  document.addEventListener('touchcancel', onTouchEnd, { passive: false });
  // Hindrer knipe-zoom i Safari
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('gesturechange', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // Mus (for testing på PC): venstre halvdel = joystick, høyre = knapp
  let mouseMode = null;
  document.addEventListener('mousedown', (e) => {
    requestWakeLock();
    if (currentView !== 'play' || e.button !== 0 || e.target === $('menuBtn')) return;
    if (e.clientX < window.innerWidth / 2) {
      mouseMode = 'stick';
      startStick('mouse', e.clientX, e.clientY);
    } else {
      mouseMode = 'button';
      pressButton();
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (mouseMode === 'stick') moveStick(e.clientX, e.clientY);
  });
  document.addEventListener('mouseup', () => {
    if (mouseMode === 'stick') endStick();
    if (mouseMode === 'button') releaseButton();
    mouseMode = null;
  });

  // ---------- Joystick ----------
  function startStick(id, x, y) {
    stick.id = id;
    stick.ox = x;
    stick.oy = y;
    stick.x = 0;
    stick.y = 0;
    stickBase.style.left = x + 'px';
    stickBase.style.top = y + 'px';
    stickKnob.style.transform = '';
    stickZone.classList.add('active');
  }

  function moveStick(x, y) {
    let dx = x - stick.ox;
    let dy = y - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > stickRadius) {
      // Drar man forbi kanten, følger joysticken etter tommelen.
      stick.ox = x - (dx / d) * stickRadius;
      stick.oy = y - (dy / d) * stickRadius;
      dx = x - stick.ox;
      dy = y - stick.oy;
      stickBase.style.left = stick.ox + 'px';
      stickBase.style.top = stick.oy + 'px';
    }
    // Styrke 0..1 med en liten dødsone i midten
    let nx = dx / stickRadius;
    let ny = dy / stickRadius;
    const m = Math.hypot(nx, ny);
    if (m < DEADZONE) { nx = 0; ny = 0; } else {
      const k = Math.min(1, (m - DEADZONE) / (1 - DEADZONE)) / m;
      nx *= k;
      ny *= k;
    }
    stick.x = nx;
    stick.y = ny;
    stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  function endStick() {
    stick.id = null;
    stick.x = 0;
    stick.y = 0;
    stickZone.classList.remove('active');
  }

  // ---------- Handlingsknappen (DYTT / SKUDD / TURBO) ----------
  function pressButton() {
    if (buttonDown) return;
    buttonDown = true;
    actionBtn.classList.add('pressed');
    if (!joined) return;
    socket.emit('ctrl:button', { id: 'action', down: true }); // sendes med en gang
    // Vis nedkjølingen med en gang (TV-en bekrefter rett etterpå).
    const g = (state && state.game) || {};
    if (g.canAct && !state.paused && performance.now() >= cooldownEnd) {
      cooldownEnd = performance.now() + cooldownTotal;
      vibrate(20);
    }
  }

  function releaseButton() {
    if (!buttonDown) return;
    buttonDown = false;
    actionBtn.classList.remove('pressed');
    if (joined) socket.emit('ctrl:button', { id: 'action', down: false });
  }

  function releaseAll() {
    endStick();
    buttonTouchId = null;
    releaseButton();
    keys.clear();
  }

  // ---------- Tastatur (testing på PC) ----------
  const KEY_DIRS = {
    KeyW: [0, -1], ArrowUp: [0, -1],
    KeyS: [0, 1], ArrowDown: [0, 1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0],
    KeyD: [1, 0], ArrowRight: [1, 0],
  };

  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    const ok = e.code === 'Space' || e.code === 'Enter';
    if (currentView === 'play') {
      if (KEY_DIRS[e.code]) { keys.add(e.code); e.preventDefault(); }
      else if (ok) { e.preventDefault(); if (!e.repeat) pressButton(); }
      return;
    }
    if (e.repeat) return;
    if (currentView === 'menu' && state && state.leader) {
      const dir = KEY_DIRS[e.code];
      if (dir && dir[1]) {
        e.preventDefault();
        const n = state.menu ? state.menu.games.length : 1;
        menuSel = (menuSel + dir[1] + n) % n;
        sendButton('menu-select', menuSel);
        renderMenu(true);
      } else if (ok) { e.preventDefault(); $('playBtn').click(); }
      else if (e.code === 'Backspace' || e.code === 'Escape') sendButton('back');
    } else if (ok) {
      e.preventDefault();
      if (currentView === 'lobby') $('startBtn').click();
      else if (currentView === 'ready') $('readyBtn').click();
      else if (currentView === 'message') $('msgBtn').click();
    } else if ((e.code === 'Backspace' || e.code === 'Escape') && currentView === 'ready') {
      if (state && state.canBack) sendButton('back');
    }
  });
  window.addEventListener('keyup', (e) => {
    if (KEY_DIRS[e.code]) keys.delete(e.code);
    if (e.code === 'Space' || e.code === 'Enter') releaseButton();
  });

  function keyboardVector() {
    let x = 0;
    let y = 0;
    for (const k of keys) { x += KEY_DIRS[k][0]; y += KEY_DIRS[k][1]; }
    const m = Math.hypot(x, y);
    return m ? [x / m, y / m] : [0, 0];
  }

  // ---------- Send joystick maks 30 ganger i sekundet, bare ved endring ----------
  setInterval(() => {
    if (!joined || !socket.connected) return;
    let x = stick.x;
    let y = stick.y;
    if (stick.id === null && keys.size) [x, y] = keyboardVector();
    if (currentView !== 'play') { x = 0; y = 0; }
    x = Math.round(x * 100) / 100;
    y = Math.round(y * 100) / 100;
    if (x === lastSentX && y === lastSentY) return;
    lastSentX = x;
    lastSentY = y;
    socket.emit('ctrl:input', { x, y });
  }, SEND_INTERVAL_MS);

  // ---------- Animasjon av nedkjølingen ----------
  function animate() {
    const now = performance.now();
    const cooling = now < cooldownEnd;
    const fill = cooling ? 1 - (cooldownEnd - now) / cooldownTotal : 1;
    actionFill.style.height = (Math.max(0, Math.min(1, fill)) * 100).toFixed(1) + '%';
    actionBtn.classList.toggle('cooling', cooling);
    if (wasCooling && !cooling) {
      // Klar igjen: kort blink
      actionBtn.classList.remove('flash');
      void actionBtn.offsetWidth; // start animasjonen på nytt
      actionBtn.classList.add('flash');
    }
    wasCooling = cooling;
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  // ---------- Hold skjermen våken (Screen Wake Lock API) ----------
  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) {
      wakeLock = null; // ikke støttet eller ikke tillatt – helt greit
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
      // Etter dvale kan forbindelsen være død – koble til med en gang.
      if (!socket.connected) socket.connect();
    } else {
      releaseAll();
    }
  });

  // ---------- Første berøring: fullskjerm + liggende på Android ----------
  let interacted = false;
  function firstInteraction() {
    requestWakeLock();
    if (interacted || currentView === 'name' || currentView === 'join') return; // ikke mens man skriver
    interacted = true;
    try {
      const el = document.documentElement;
      if (!isIos() && !isStandalone() && document.fullscreenEnabled && el.requestFullscreen
          && window.matchMedia('(pointer: coarse)').matches) {
        el.requestFullscreen({ navigationUI: 'hide' })
          .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'))
          .catch(() => {});
      }
    } catch (e) { /* ikke støttet */ }
  }

  function isIos() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  }

  window.addEventListener('resize', measureStick);

  // ---------- Start ----------
  measureStick();
  requestWakeLock();
  if (!roomCode) showJoin();
  else showMessage('Kobler til …', `Rom ${roomCode}`);
})();
