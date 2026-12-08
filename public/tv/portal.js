// =============================================================================
// portal.js – "hjernen" i Partykanalen (ingen HTML/DOM her, bare logikk).
//
// Flyten på TV-en:
//   start     Skann QR-koden og skriv navn. Lederen trykker START.
//   menu      Lederen velger spill på mobilen.
//   intro     "Slik spiller du". Alle trykker KLAR. Lederen kan gå tilbake.
//   game      Spillet kjører. Pause hvis noen mister kontakten.
//   postgame  Vinnerskjerm. Alle trykker SPILL IGJEN, eller lederen velger nytt spill.
//
// Lederen er den første som kobler til. Mister lederen kontakten, går
// rollen videre til en annen spiller.
//
// tv.js kobler denne til nettverket (Socket.IO) og til skjermen (HTML/canvas).
// test/portal-logic.js tester den direkte i Node.
// =============================================================================
(function (root) {
  'use strict';

  const STEP = 1 / 60;          // fast tidssteg for spillene
  const KICK_AFTER = 30;        // sekunder frakoblet (utenfor en kamp) før plassen frigjøres
  const RESUME_SECONDS = 3;     // nedtelling etter pause
  const silentAudio = { tone() {}, noise() {} };

  // opts: { games, maxPlayers, playerInfo, send(slot, state), kick(slot), audio, onChange() }
  function createPortal(opts) {
    const games = opts.games;
    const N = opts.maxPlayers;
    const BASE = opts.playerInfo;
    const sfx = opts.audio || silentAudio;
    const onChange = opts.onChange || function () {};

    let phase = 'start';
    const players = [];
    const ready = [];
    const lastSent = [];
    let leader = null;
    let menuIndex = 0;
    let current = null;       // { def, game, host, slots, gameState }
    let pausedFor = null;     // plassen vi venter på under en kamp
    let resumeLeft = 0;
    let lastResumeShown = 0;
    let accumulator = 0;
    let flushQueued = false;

    for (let i = 0; i < N; i++) {
      players[i] = { slot: i, occupied: false, connected: false, name: '', goneFor: 0, kickSent: false };
      ready[i] = false;
      lastSent[i] = null;
    }

    // ---------- Hjelpere ----------
    // Spillerinfo med navn og farge, slik spillene og skjermen bruker den.
    function info(slot) {
      const base = BASE[slot];
      return Object.assign({}, base, { slot, name: players[slot].name || base.name });
    }
    const connected = () => players.filter((p) => p.connected);
    const allNamed = () => players.every((p) => !p.connected || !!p.name);
    const isFrozen = () => phase === 'game' && (pausedFor !== null || resumeLeft > 0);

    function changed() {
      queueFlush();
      onChange();
    }

    // Kan spillet velges nå? Sjekker antall spillere og at alle har navn.
    function availability(def) {
      const count = connected().length;
      if (!allNamed()) return { enabled: false, reason: 'Venter på navn' };
      if (count < def.minPlayers) return { enabled: false, reason: `Trenger ${def.minPlayers} spillere` };
      if (count > def.maxPlayers) return { enabled: false, reason: `Maks ${def.maxPlayers} spillere` };
      return { enabled: true, reason: '' };
    }

    function playersText(def) {
      return def.minPlayers === def.maxPlayers ? `${def.minPlayers} spillere` : `${def.minPlayers}–${def.maxPlayers} spillere`;
    }

    // ---------- Leder ----------
    function ensureLeader() {
      if (leader !== null && players[leader].connected) return;
      const here = connected();
      if (here.length) {
        const before = leader;
        leader = here[0].slot;
        if (before !== null && before !== leader) sfx.tone({ freq: 880, dur: 0.12, type: 'triangle', vol: 0.15 });
      } else if (leader !== null && !players[leader].occupied) {
        leader = null;
      }
    }

    // ---------- Spillere kobler til / fra (fra serveren) ----------
    function setPlayers(list) {
      if (!Array.isArray(list)) return;
      for (const p of list) {
        if (!(p.slot >= 0 && p.slot < N)) continue;
        const prev = players[p.slot];
        const next = {
          slot: p.slot,
          occupied: !!p.occupied,
          connected: !!p.connected,
          name: p.name || '',
          goneFor: prev.goneFor,
          kickSent: prev.kickSent,
        };
        if (prev.connected && !next.connected) {
          next.goneFor = 0;
          next.kickSent = false;
          if (phase !== 'game') ready[p.slot] = false;
          if (current) current.game.onInput(p.slot, { type: 'move', x: 0, y: 0 });
        }
        if (!prev.connected && next.connected) {
          sfx.tone({ freq: 520, to: 780, dur: 0.18, type: 'sine', vol: 0.25 });
        }
        if (!next.occupied) ready[p.slot] = false;
        if (prev.connected !== next.connected || prev.occupied !== next.occupied || prev.name !== next.name) {
          lastSent[p.slot] = null;
        }
        players[p.slot] = next;
      }
      ensureLeader();

      // Har en deltaker forsvunnet helt (plassen er frigjort)? Da går vi til menyen.
      if (current && current.slots.some((s) => !players[s].occupied)) goMenu();

      updatePause();
      checkAllReady();
      changed();
    }

    function updatePause() {
      if (phase !== 'game' || !current) return;
      const missing = current.slots.find((s) => !players[s].connected);
      if (missing !== undefined) {
        pausedFor = missing;
        resumeLeft = 0;
      } else if (pausedFor !== null) {
        pausedFor = null;
        resumeLeft = RESUME_SECONDS;
        lastResumeShown = 0;
      }
    }

    // ---------- Overganger mellom skjermene ----------
    function closeGame() {
      if (current && current.game.destroy) current.game.destroy();
      current = null;
      pausedFor = null;
      resumeLeft = 0;
      ready.fill(false);
    }

    function goStart() {
      closeGame();
      phase = 'start';
      changed();
    }

    function goMenu() {
      closeGame();
      phase = 'menu';
      changed();
    }

    // Lederen har valgt et spill: lag en ny spill-instans og vis "Slik spiller du".
    function openGame(def) {
      closeGame();
      const slots = connected().map((p) => p.slot);
      const gameState = [];
      const host = {
        width: 1920,
        height: 1080,
        players: players.map((p) => info(p.slot)),
        slots,
        audio: sfx,
        setControllerState(slot, data) {
          if (!current || current.host !== host) return; // gammelt spill – ignorer
          gameState[slot] = Object.assign({}, gameState[slot], data);
          queueFlush();
        },
        matchOver() {
          if (!current || current.host !== host) return;
          phase = 'postgame';
          ready.fill(false);
          changed();
        },
      };
      current = { def, host, slots, gameState, game: def.create(host) };
      phase = 'intro';
      sfx.tone({ freq: 440, to: 880, dur: 0.25, type: 'triangle', vol: 0.2 });
      changed();
    }

    function startMatch() {
      phase = 'game';
      ready.fill(false);
      pausedFor = null;
      resumeLeft = 0;
      current.gameState.length = 0;
      current.game.startMatch();
      changed();
    }

    // Alle deltakere har trykket KLAR / SPILL IGJEN?
    function checkAllReady() {
      if (!current || (phase !== 'intro' && phase !== 'postgame')) return;
      if (current.slots.every((s) => players[s].connected && ready[s])) startMatch();
    }

    // ---------- Input fra mobilene ----------
    function input(msg) {
      const slot = msg.slot;
      const p = players[slot];
      if (!p || !p.connected) return;
      const isLeader = slot === leader;

      if (msg.type === 'button' && msg.id !== 'action') {
        if (msg.down === false) return;
        switch (msg.id) {
          case 'start':
            if (phase === 'start' && isLeader && canStart()) {
              sfx.tone({ freq: 523, to: 1046, dur: 0.3, type: 'triangle', vol: 0.2 });
              goMenu();
            }
            return;
          case 'menu-select':
            if (phase === 'menu' && isLeader) selectGame(Number(msg.value));
            return;
          case 'menu-move':
            if (phase === 'menu' && isLeader) selectGame((menuIndex + (Number(msg.value) || 0) + games.length) % games.length);
            return;
          case 'menu-confirm':
            if (phase !== 'menu' || !isLeader) return;
            if (msg.value !== undefined) selectGame(Number(msg.value));
            if (availability(games[menuIndex]).enabled) openGame(games[menuIndex]);
            else sfx.tone({ freq: 160, dur: 0.25, type: 'square', vol: 0.15 });
            return;
          case 'back':
            if (!isLeader) return;
            if (phase === 'intro' || phase === 'postgame') goMenu();
            else if (phase === 'menu') goStart();
            return;
          case 'exit':
            if (phase === 'game' && isLeader) goMenu();
            return;
          case 'ready':
            if ((phase === 'intro' || phase === 'postgame') && current && current.slots.includes(slot)) {
              ready[slot] = !ready[slot];
              if (ready[slot]) sfx.tone({ freq: 660, to: 990, dur: 0.15, type: 'triangle', vol: 0.25 });
              changed();
              checkAllReady();
            }
            return;
          default:
            return;
        }
      }

      // Joystick og spillknapp går videre til spillet.
      if (phase === 'game' && current && current.slots.includes(slot)) {
        if (msg.type === 'move' || !isFrozen()) current.game.onInput(slot, msg);
      }
    }

    function canStart() {
      return connected().length >= 1 && allNamed();
    }

    function selectGame(i) {
      if (!(i >= 0 && i < games.length) || i === menuIndex) return;
      menuIndex = i;
      sfx.tone({ freq: 700, dur: 0.05, type: 'square', vol: 0.08 });
      changed();
    }

    // ---------- Tid ----------
    // Kalles hvert skjermbilde med tiden siden forrige. Kjører spillet i faste steg.
    function frame(dt) {
      if (dt > 0.25) dt = 0.25;

      // Plasser som står tomme lenge (utenfor en kamp) frigjøres.
      if (phase !== 'game') {
        for (const p of players) {
          if (!p.occupied || p.connected || p.kickSent) continue;
          p.goneFor += dt;
          if (p.goneFor > KICK_AFTER) {
            p.kickSent = true;
            if (opts.kick) opts.kick(p.slot);
          }
        }
      }

      // Nedtelling etter pause
      if (resumeLeft > 0) {
        resumeLeft = Math.max(0, resumeLeft - dt);
        const shown = Math.ceil(resumeLeft);
        if (shown !== lastResumeShown) {
          lastResumeShown = shown;
          if (shown > 0) sfx.tone({ freq: 440, dur: 0.12, type: 'square', vol: 0.12 });
          changed();
        }
      }

      if (current && !isFrozen()) {
        accumulator += dt;
        while (accumulator >= STEP) {
          current.game.update(STEP);
          accumulator -= STEP;
          if (!current) break; // spillet kan ha blitt lukket
        }
      } else {
        accumulator = 0;
      }
    }

    // ---------- Status til mobilene ----------
    function stateFor(slot) {
      const p = players[slot];
      const isLeader = slot === leader;
      const leaderName = leader !== null ? info(leader).name : '';
      const s = {
        slot,
        name: p.name,
        leader: isLeader,
        leaderName,
        phase,
        view: 'lobby',
        notice: null,
        paused: isFrozen(),
        gameTitle: current ? current.def.title : null,
      };

      if (!p.name) {
        s.view = 'name';
        s.notice = 'Skriv inn navnet ditt';
        return s;
      }

      switch (phase) {
        case 'start':
          s.view = 'lobby';
          s.canStart = isLeader && canStart();
          if (isLeader) s.notice = s.canStart ? 'Trykk START når alle er med' : 'Venter på at alle skriver navn …';
          else s.notice = `Venter på at ${leaderName} starter …`;
          break;

        case 'menu':
          s.view = 'menu';
          s.menu = {
            selected: menuIndex,
            games: games.map((g) => {
              const a = availability(g);
              return { id: g.id, title: g.title, tagline: g.tagline, players: playersText(g), enabled: a.enabled, reason: a.reason };
            }),
          };
          s.notice = isLeader ? 'Velg et spill' : `${leaderName} velger spill …`;
          break;

        case 'intro':
        case 'postgame': {
          s.view = 'ready';
          s.ready = !!ready[slot];
          s.readyLabel = phase === 'postgame' ? 'SPILL IGJEN' : 'KLAR';
          s.canBack = isLeader;
          const waiting = current.slots.find((o) => o !== slot && !(players[o].connected && ready[o]));
          if (waiting !== undefined && !players[waiting].connected) s.notice = `Venter på ${info(waiting).name} …`;
          else if (ready[slot]) s.notice = waiting !== undefined ? `Venter på ${info(waiting).name} …` : 'Starter …';
          else s.notice = phase === 'postgame' ? 'Trykk SPILL IGJEN for ny kamp' : 'Trykk KLAR når du er klar!';
          break;
        }

        case 'game':
          s.view = 'play';
          s.canExit = isLeader;
          if (pausedFor !== null) s.notice = `Venter på ${info(pausedFor).name} …`;
          else if (resumeLeft > 0) s.notice = `Fortsetter om ${Math.ceil(resumeLeft)} …`;
          break;

        default:
          break;
      }

      if (current && (phase === 'game' || phase === 'postgame')) s.game = current.gameState[slot] || {};
      return s;
    }

    // Samler endringer og sender bare til mobiler der noe faktisk er endret.
    function queueFlush() {
      if (flushQueued) return;
      flushQueued = true;
      Promise.resolve().then(flush);
    }

    function flush() {
      flushQueued = false;
      for (let i = 0; i < N; i++) {
        if (!players[i].occupied) continue;
        const state = stateFor(i);
        const json = JSON.stringify(state);
        if (json === lastSent[i]) continue;
        lastSent[i] = json;
        opts.send(i, state);
      }
    }

    // Ny TV-forbindelse eller nytt rom: send alt på nytt.
    function resendAll() {
      lastSent.fill(null);
      queueFlush();
    }

    // Brukes når TV-en får et helt nytt rom.
    function resetRoom() {
      closeGame();
      phase = 'start';
      leader = null;
      menuIndex = 0;
      for (let i = 0; i < N; i++) {
        players[i] = { slot: i, occupied: false, connected: false, name: '', goneFor: 0, kickSent: false };
      }
      resendAll();
      onChange();
    }

    // ---------- Offentlig API ----------
    return {
      setPlayers,
      input,
      frame,
      resendAll,
      resetRoom,
      flushNow: flush,
      stateFor,
      info,
      availability,
      playersText,
      // TV-en kan også styre menyen med tastatur (for PC koblet til TV med HDMI).
      keyboard(action) {
        if (phase === 'menu') {
          if (action === 'prev') selectGame((menuIndex - 1 + games.length) % games.length);
          if (action === 'next') selectGame((menuIndex + 1) % games.length);
          if (action === 'ok' && availability(games[menuIndex]).enabled) openGame(games[menuIndex]);
          if (action === 'back') goStart();
        } else if (phase === 'start' && action === 'ok' && canStart()) {
          goMenu();
        } else if ((phase === 'intro' || phase === 'postgame') && action === 'back') {
          goMenu();
        }
      },
      get phase() { return phase; },
      get players() { return players; },
      get ready() { return ready; },
      get leader() { return leader; },
      get menuIndex() { return menuIndex; },
      get games() { return games; },
      get current() { return current; },
      get pausedFor() { return pausedFor; },
      get resumeLeft() { return resumeLeft; },
      get frozen() { return isFrozen(); },
    };
  }

  root.createPortal = createPortal;
})(typeof window !== 'undefined' ? window : globalThis);
