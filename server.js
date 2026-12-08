// =============================================================================
// server.js – det GENERISKE laget for Partykanalen (TV-spill med mobilkontroller).
//
// Serveren vet ingenting om spillene eller menyen. Den gjør bare dette:
//   1. Serverer nettsidene (TV, kontroller, spill) som statiske filer.
//   2. Lager rom med romkoder på 4 bokstaver når en TV kobler til.
//   3. Kobler mobilkontrollere til en plass ("slot") i rommet, og gir dem
//      samme plass tilbake hvis de mister nett (via en spiller-ID).
//      Den husker også spillerens navn.
//   4. Videresender input fra mobilene til TV-en, og status fra TV-en
//      tilbake til hver mobil.
//
// TV-en er "sjefen" (host-authoritative): all spillfysikk kjører i
// TV-nettleseren.
//
// Meldinger (Socket.IO-hendelser):
//   TV -> server:          tv:create, tv:state, tv:kick
//   server -> TV:          room:players, input
//   kontroller -> server:  ctrl:join, ctrl:profile, ctrl:input, ctrl:button
//   server -> kontroller:  state, room:host, room:closed, ctrl:kicked, ctrl:replaced
// =============================================================================

const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Bokstaver uten forvekslbare tegn (ingen I, L eller O – de ligner 1 og 0).
const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 4;
const ROOM_CODE_RE = new RegExp(`^[${ROOM_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

// Hvor lenge et rom lever etter at TV-en har forsvunnet (f.eks. ved oppdatering av siden).
const TV_GRACE_MS = 2 * 60 * 1000;

// -----------------------------------------------------------------------------
// Finn PC-ens lokale IP-adresse på wifi/nettverket
// -----------------------------------------------------------------------------

// Lager en sortert liste over IPv4-adresser, der den mest sannsynlige
// wifi-adressen kommer først. Virtuelle nettverkskort (WSL, Docker, VPN …) havner sist.
function getLocalAddresses() {
  const virtualRe = /vethernet|virtual|vmware|vbox|virtualbox|hyper-v|docker|wsl|loopback|bluetooth|tailscale|zerotier|hamachi|vpn|tap|tun|utun|bridge|br-/i;
  const wifiRe = /wi-?fi|wlan|wireless|trådløs|^en0$|^wl/i;
  const list = [];

  for (const [name, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos || []) {
      const isV4 = info.family === 'IPv4' || info.family === 4;
      if (!isV4 || info.internal || info.address.startsWith('169.254.')) continue;

      let score = 0;
      if (wifiRe.test(name)) score += 100;
      if (virtualRe.test(name)) score -= 200;
      if (info.address.startsWith('192.168.')) score += 30;
      else if (info.address.startsWith('10.')) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(info.address)) score += 10;
      list.push({ name, address: info.address, score });
    }
  }
  return list.sort((a, b) => b.score - a.score);
}

function pickLocalIp() {
  // Kan overstyres manuelt: HOST_IP=192.168.1.50 npm start
  if (process.env.HOST_IP) return process.env.HOST_IP;
  const list = getLocalAddresses();
  return list.length ? list[0].address : 'localhost';
}

// -----------------------------------------------------------------------------
// Rom
// -----------------------------------------------------------------------------

// rooms: romkode -> {
//   code, hostToken, tvSocketId, maxPlayers, tvGoneTimer,
//   slots: [ null | { playerId, socketId, connected, name, lastState } ]
// }
const rooms = new Map();

function makeRoomCode() {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error('Fant ingen ledig romkode');
}

// Kort oppsummering av plassene som sendes til TV-en.
function playersSummary(room) {
  return room.slots.map((s, i) => ({
    slot: i,
    occupied: !!s,
    connected: !!(s && s.connected),
    name: s ? s.name : '',
  }));
}

// Spillernavn: maks 12 tegn, uten kontrolltegn og HTML-tegn.
function cleanName(v) {
  return String(v || '').replace(/[\u0000-\u001f<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
}

// Valgfri verdi på knappetrykk (f.eks. hvilket spill i menyen): kort tekst eller tall.
function cleanValue(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') return v.slice(0, 32);
  return undefined;
}

function clampNumber(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
}

// -----------------------------------------------------------------------------
// Start serveren
// -----------------------------------------------------------------------------

function startServer(options = {}) {
  const port = options.port ?? DEFAULT_PORT;
  const host = options.host ?? '0.0.0.0';
  const quiet = !!options.quiet;
  const localIp = options.localIp || pickLocalIp();

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    // Hyppigere ping, så vi oppdager raskt at en mobil har gått i dvale.
    pingInterval: 5000,
    pingTimeout: 8000,
  });

  // Adressen mobilene skal åpne. Porten hentes etter at serveren lytter (port 0 = tilfeldig i tester).
  const baseUrl = () => `http://${localIp}:${server.address().port}`;

  // --- HTTP-ruter ---------------------------------------------------------------
  app.get('/', (req, res) => res.redirect('/tv'));
  app.get('/tv', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'tv', 'index.html')));
  app.get('/c', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'controller', 'index.html')));

  // Web app-manifest lages dynamisk, slik at "Legg til på Hjem-skjerm"
  // husker romkoden (start_url inneholder ?room=KODE).
  app.get('/c/manifest.webmanifest', (req, res) => {
    const room = String(req.query.room || '').toUpperCase();
    const startUrl = ROOM_CODE_RE.test(room) ? `/c?room=${room}` : '/c';
    res.type('application/manifest+json').send(JSON.stringify({
      name: 'Partykanalen – kontroller',
      short_name: 'Partykanalen',
      start_url: startUrl,
      scope: '/',
      display: 'standalone',
      orientation: 'landscape',
      background_color: '#1b1b2f',
      theme_color: '#1b1b2f',
      icons: [
        { src: '/controller/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/controller/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    }));
  });

  app.use(express.static(PUBLIC_DIR, { index: false }));

  // --- Hjelpefunksjoner for rom ------------------------------------------------
  function notifyTvPlayers(room) {
    if (room.tvSocketId) io.to(room.tvSocketId).emit('room:players', playersSummary(room));
  }

  function emitToSlot(room, slotIndex, event, data) {
    const s = room.slots[slotIndex];
    if (s && s.socketId) io.to(s.socketId).emit(event, data);
  }

  function deleteRoom(room) {
    clearTimeout(room.tvGoneTimer);
    room.slots.forEach((s, i) => emitToSlot(room, i, 'room:closed', {}));
    rooms.delete(room.code);
    if (!quiet) console.log(`[rom ${room.code}] slettet`);
  }

  async function roomInfoForTv(room) {
    const joinUrl = `${baseUrl()}/c?room=${room.code}`;
    const qr = await QRCode.toDataURL(joinUrl, { margin: 1, width: 640, errorCorrectionLevel: 'M' });
    return {
      ok: true,
      room: room.code,
      hostToken: room.hostToken,
      joinUrl,
      joinHost: `${localIp}:${server.address().port}/c`,
      qr,
      maxPlayers: room.maxPlayers,
      players: playersSummary(room),
    };
  }

  // --- Socket.IO ---------------------------------------------------------------
  io.on('connection', (socket) => {
    // socket.data.role = 'tv' | 'controller'; socket.data.room = romkode; socket.data.slot = plassnummer

    // ===== TV =====
    // TV-en ber om et rom. Har den romkode + hostToken fra før (f.eks. etter
    // oppdatering av siden), får den samme rom tilbake.
    socket.on('tv:create', async (msg, ack) => {
      if (typeof ack !== 'function') return;
      try {
        msg = msg || {};
        let room = null;
        const wanted = rooms.get(String(msg.room || '').toUpperCase());
        if (wanted && msg.hostToken && wanted.hostToken === msg.hostToken) {
          room = wanted; // gjenoppkobling av TV
        } else {
          const maxPlayers = Math.round(clampNumber(msg.maxPlayers || 2, 1, 8));
          room = {
            code: makeRoomCode(),
            hostToken: crypto.randomUUID(),
            tvSocketId: null,
            maxPlayers,
            tvGoneTimer: null,
            slots: new Array(maxPlayers).fill(null),
          };
          rooms.set(room.code, room);
          if (!quiet) console.log(`[rom ${room.code}] opprettet`);
        }

        // En gammel TV-fane som fortsatt er åpen, mister rommet.
        if (room.tvSocketId && room.tvSocketId !== socket.id) {
          io.to(room.tvSocketId).emit('room:closed', { reason: 'replaced' });
        }
        clearTimeout(room.tvGoneTimer);
        room.tvSocketId = socket.id;
        socket.data.role = 'tv';
        socket.data.room = room.code;

        room.slots.forEach((s, i) => emitToSlot(room, i, 'room:host', { connected: true }));
        ack(await roomInfoForTv(room));
      } catch (err) {
        console.error(err);
        ack({ ok: false, error: 'server' });
      }
    });

    // TV-en sender status til én bestemt kontroller. Serveren husker siste
    // status, slik at en mobil som kobler til på nytt får den med en gang.
    socket.on('tv:state', (msg) => {
      if (socket.data.role !== 'tv' || !msg) return;
      const room = rooms.get(socket.data.room);
      if (!room) return;
      const slot = room.slots[msg.slot];
      if (!slot || typeof msg.state !== 'object') return;
      slot.lastState = msg.state;
      emitToSlot(room, msg.slot, 'state', msg.state);
    });

    // TV-en kan frigjøre en plass (f.eks. når en spiller har vært borte lenge i lobbyen).
    socket.on('tv:kick', (msg) => {
      if (socket.data.role !== 'tv' || !msg) return;
      const room = rooms.get(socket.data.room);
      if (!room || !room.slots[msg.slot]) return;
      emitToSlot(room, msg.slot, 'ctrl:kicked', {});
      const old = room.slots[msg.slot];
      room.slots[msg.slot] = null;
      if (old.socketId) {
        const oldSocket = io.sockets.sockets.get(old.socketId);
        if (oldSocket) oldSocket.data.slot = undefined;
      }
      notifyTvPlayers(room);
    });

    // ===== KONTROLLER =====
    socket.on('ctrl:join', (msg, ack) => {
      if (typeof ack !== 'function') return;
      msg = msg || {};
      const code = String(msg.room || '').toUpperCase().trim();
      const playerId = String(msg.playerId || '').slice(0, 64);

      if (!ROOM_CODE_RE.test(code)) return ack({ ok: false, error: 'bad-code' });
      const room = rooms.get(code);
      if (!room) return ack({ ok: false, error: 'no-room' });
      if (!playerId) return ack({ ok: false, error: 'bad-id' });

      // 1) Har denne spiller-ID-en allerede en plass? Da får den samme plass tilbake.
      let index = room.slots.findIndex((s) => s && s.playerId === playerId);

      // 2) Ellers: ta første ledige plass.
      if (index === -1) index = room.slots.findIndex((s) => s === null);

      // 3) Ingen ledig plass: rommet er fullt.
      if (index === -1) return ack({ ok: false, error: 'full', maxPlayers: room.maxPlayers });

      let slot = room.slots[index];
      if (slot && slot.socketId && slot.socketId !== socket.id) {
        // Samme spiller har åpnet siden i en ny fane/app – den gamle kobles fra.
        const old = io.sockets.sockets.get(slot.socketId);
        if (old) {
          old.data.slot = undefined;
          old.emit('ctrl:replaced', {});
          old.disconnect(true);
        }
      }
      if (!slot) {
        slot = { playerId, socketId: null, connected: false, name: '', lastState: null };
        room.slots[index] = slot;
      }
      // Navnet huskes på mobilen og sendes med, så man slipper å skrive det på nytt.
      const name = cleanName(msg.name);
      if (name) slot.name = name;
      slot.socketId = socket.id;
      slot.connected = true;

      socket.data.role = 'controller';
      socket.data.room = room.code;
      socket.data.slot = index;

      ack({ ok: true, room: room.code, slot: index, hostConnected: !!room.tvSocketId });
      if (slot.lastState) socket.emit('state', slot.lastState);
      notifyTvPlayers(room);
      if (!quiet) console.log(`[rom ${room.code}] spiller ${index + 1} tilkoblet`);
    });

    // Hjelper: finn rommet og plassen til denne kontrolleren.
    // allowWithoutTv: profilen kan lagres selv om TV-en er borte et øyeblikk.
    function controllerContext(allowWithoutTv) {
      if (socket.data.role !== 'controller' || socket.data.slot === undefined) return null;
      const room = rooms.get(socket.data.room);
      if (!room || (!room.tvSocketId && !allowWithoutTv)) return null;
      const slot = room.slots[socket.data.slot];
      if (!slot || slot.socketId !== socket.id) return null;
      return { room, index: socket.data.slot };
    }

    // Spilleren har skrevet inn (eller endret) navnet sitt.
    socket.on('ctrl:profile', (msg) => {
      const ctx = controllerContext(true);
      if (!ctx || !msg) return;
      const name = cleanName(msg.name);
      if (!name) return;
      ctx.room.slots[ctx.index].name = name;
      notifyTvPlayers(ctx.room);
    });

    // Joystick: x og y mellom -1 og 1 (y er nedover, som på skjermen).
    socket.on('ctrl:input', (msg) => {
      const ctx = controllerContext();
      if (!ctx || !msg) return;
      io.to(ctx.room.tvSocketId).emit('input', {
        slot: ctx.index,
        type: 'move',
        x: clampNumber(msg.x, -1, 1),
        y: clampNumber(msg.y, -1, 1),
      });
    });

    // Knapper: { id: 'action' | 'ready' | 'start' | 'menu-select' | ..., down, value }
    // Serveren vet ikke hva knappene betyr – TV-en bestemmer.
    socket.on('ctrl:button', (msg) => {
      const ctx = controllerContext();
      if (!ctx || !msg) return;
      io.to(ctx.room.tvSocketId).emit('input', {
        slot: ctx.index,
        type: 'button',
        id: String(msg.id || 'action').slice(0, 32),
        down: msg.down !== false,
        value: cleanValue(msg.value),
      });
    });

    // ===== FRAKOBLING =====
    socket.on('disconnect', () => {
      const room = rooms.get(socket.data.room);
      if (!room) return;

      if (socket.data.role === 'tv' && room.tvSocketId === socket.id) {
        // TV-en er borte. Vi venter litt før rommet slettes, i tilfelle siden bare lastes på nytt.
        room.tvSocketId = null;
        room.slots.forEach((s, i) => emitToSlot(room, i, 'room:host', { connected: false }));
        room.tvGoneTimer = setTimeout(() => deleteRoom(room), TV_GRACE_MS);
      }

      if (socket.data.role === 'controller' && socket.data.slot !== undefined) {
        const slot = room.slots[socket.data.slot];
        // Plassen beholdes (reservert for spiller-ID-en) så spilleren kan komme tilbake.
        if (slot && slot.socketId === socket.id) {
          slot.connected = false;
          slot.socketId = null;
          notifyTvPlayers(room);
          if (!quiet) console.log(`[rom ${room.code}] spiller ${socket.data.slot + 1} frakoblet`);
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actualPort = server.address().port;
      if (!quiet) printStartupInfo(localIp, actualPort);
      resolve({
        app,
        io,
        server,
        port: actualPort,
        localIp,
        rooms,
        close: () => new Promise((done) => {
          for (const room of rooms.values()) clearTimeout(room.tvGoneTimer);
          rooms.clear();
          io.close();
          server.close(() => done());
        }),
      });
    });
  });
}

function printStartupInfo(localIp, port) {
  const others = getLocalAddresses().filter((a) => a.address !== localIp);
  console.log('');
  console.log('  ==============================================');
  console.log('   PARTYKANALEN kjører!');
  console.log('  ==============================================');
  console.log('');
  console.log(`   Åpne denne adressen i nettleseren på TV-en:`);
  console.log('');
  console.log(`     http://${localIp}:${port}/tv`);
  console.log('');
  console.log('   Mobilene kobler til ved å skanne QR-koden på TV-en.');
  console.log('   (Mobilene må være på samme wifi som denne PC-en.)');
  if (others.length) {
    console.log('');
    console.log('   Fungerer ikke adressen over? Prøv en av disse:');
    for (const a of others) console.log(`     http://${a.address}:${port}/tv   (${a.name})`);
  }
  console.log('');
}

// Start serveren bare når filen kjøres direkte (npm start), ikke når testene henter den inn.
if (require.main === module) {
  startServer().catch((err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${DEFAULT_PORT} er allerede i bruk. Kjører serveren allerede i et annet vindu?`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
}

module.exports = { startServer, getLocalAddresses, ROOM_ALPHABET };
