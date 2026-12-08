// Testskript: starter serveren på en tilfeldig port og simulerer en TV og
// flere mobilkontrollere med socket.io-client. Sjekker rom, tilkobling,
// input, status tilbake til mobilen, fullt rom og gjenoppkobling.
//
// Kjør med:  npm test   (eller  node test/simulate-controllers.js)
const assert = require('assert/strict');
const { io } = require('socket.io-client');
const { startServer, ROOM_ALPHABET } = require('../server');

let passed = 0;
async function step(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// --- Hjelpefunksjoner ---
function connect(url) {
  return new Promise((resolve, reject) => {
    const s = io(url, { transports: ['websocket'], reconnection: false, forceNew: true });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function emitAck(socket, event, data) {
  return socket.timeout(3000).emitWithAck(event, data);
}

// Venter på en hendelse som oppfyller en betingelse.
function waitFor(socket, event, predicate = () => true, ms = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Fikk ikke "${event}" innen ${ms} ms`));
    }, ms);
    function handler(data) {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });
}

// Sjekker at en hendelse IKKE kommer.
function expectNothing(socket, event, ms = 300) {
  return new Promise((resolve, reject) => {
    const handler = (d) => reject(new Error(`Uventet "${event}": ${JSON.stringify(d)}`));
    socket.on(event, handler);
    setTimeout(() => { socket.off(event, handler); resolve(); }, ms);
  });
}

async function main() {
  const srv = await startServer({ port: 0, quiet: true, localIp: '127.0.0.1' });
  const url = `http://127.0.0.1:${srv.port}`;
  console.log(`\nTester mot ${url}\n`);
  const sockets = [];
  const track = (s) => { sockets.push(s); return s; };

  try {
    // ---------- HTTP ----------
    await step('HTTP: /tv, /c, socket.io-klient og manifest svarer', async () => {
      const files = ['/tv', '/c?room=ABCD', '/socket.io/socket.io.js', '/tv/portal.js', '/games/shared/gamekit.js',
        '/games/sumo/sumo.js', '/games/airhockey/airhockey.js', '/games/lysloype/lysloype.js', '/controller/icons/icon-180.png'];
      for (const p of files) {
        const res = await fetch(url + p);
        assert.equal(res.status, 200, `${p} ga ${res.status}`);
      }
      const manifest = await (await fetch(url + '/c/manifest.webmanifest?room=WXYZ')).json();
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.start_url, '/c?room=WXYZ');
    });

    // ---------- Rom ----------
    const tv = track(await connect(url));
    let info;
    await step('TV får et rom med 4-bokstavs kode og QR-kode', async () => {
      info = await emitAck(tv, 'tv:create', { maxPlayers: 2 });
      assert.ok(info.ok);
      assert.match(info.room, new RegExp(`^[${ROOM_ALPHABET}]{4}$`));
      assert.ok(!/[IO01L]/.test(info.room), 'romkoden skal ikke ha forvekslbare tegn');
      assert.ok(info.qr.startsWith('data:image/png;base64,'));
      assert.equal(info.joinUrl, `${url}/c?room=${info.room}`);
      assert.equal(info.players.length, 2);
    });

    // ---------- Tilkobling ----------
    const p1 = track(await connect(url));
    await step('Kontroller 1 kobler til og blir Spiller 1 (plass 0)', async () => {
      const tvUpdate = waitFor(tv, 'room:players', (l) => l[0].connected);
      const res = await emitAck(p1, 'ctrl:join', { room: info.room.toLowerCase(), playerId: 'spiller-en' });
      assert.deepEqual([res.ok, res.slot], [true, 0]);
      await tvUpdate;
    });

    const p2 = track(await connect(url));
    await step('Kontroller 2 kobler til med navn og blir Spiller 2 (plass 1)', async () => {
      const tvUpdate = waitFor(tv, 'room:players', (l) => l[1].connected && l[1].name === 'Kari');
      const res = await emitAck(p2, 'ctrl:join', { room: info.room, playerId: 'spiller-to', name: 'Kari' });
      assert.deepEqual([res.ok, res.slot], [true, 1]);
      await tvUpdate;
    });

    await step('Navn kan settes/endres, og blir renset (maks 12 tegn, ingen HTML)', async () => {
      const tvUpdate = waitFor(tv, 'room:players', (l) => l[0].name === 'Ola Nordmann');
      p1.emit('ctrl:profile', { name: '  Ola   <Nordmann> og resten  ' });
      await tvUpdate;
      const nothing = expectNothing(tv, 'room:players');
      p1.emit('ctrl:profile', { name: '   ' }); // tomt navn ignoreres
      await nothing;
    });

    const p3 = track(await connect(url));
    await step('En tredje kontroller får beskjed om at rommet er fullt', async () => {
      const res = await emitAck(p3, 'ctrl:join', { room: info.room, playerId: 'spiller-tre' });
      assert.equal(res.ok, false);
      assert.equal(res.error, 'full');
    });

    await step('Ukjent rom og ugyldig kode gir tydelige feil', async () => {
      const r1 = await emitAck(p3, 'ctrl:join', { room: 'ZZZZ', playerId: 'x' });
      assert.equal(r1.error, info.room === 'ZZZZ' ? 'full' : 'no-room');
      const r2 = await emitAck(p3, 'ctrl:join', { room: 'AB1', playerId: 'x' });
      assert.equal(r2.error, 'bad-code');
    });

    // ---------- Input ----------
    await step('Joystick-input videresendes til TV-en (og klippes til -1..1)', async () => {
      const got = waitFor(tv, 'input', (m) => m.type === 'move' && m.slot === 0);
      p1.emit('ctrl:input', { x: 0.5, y: -3 });
      const m = await got;
      assert.deepEqual([m.x, m.y], [0.5, -1]);
    });

    await step('Knappetrykk videresendes til TV-en med riktig plass', async () => {
      const got = waitFor(tv, 'input', (m) => m.type === 'button');
      p2.emit('ctrl:button', { id: 'action', down: true });
      const m = await got;
      assert.deepEqual([m.slot, m.id, m.down], [1, 'action', true]);
    });

    await step('Knappetrykk kan ha en verdi (f.eks. valgt spill i menyen)', async () => {
      const got = waitFor(tv, 'input', (m) => m.id === 'menu-select');
      p1.emit('ctrl:button', { id: 'menu-select', value: 2 });
      assert.equal((await got).value, 2);
      const got2 = waitFor(tv, 'input', (m) => m.id === 'menu-confirm');
      p1.emit('ctrl:button', { id: 'menu-confirm', value: { lur: 'objekt' } });
      assert.equal((await got2).value, undefined, 'bare tall og korte tekster slippes gjennom');
    });

    await step('Kontroller som ikke har fått plass kan ikke sende input', async () => {
      const nothing = expectNothing(tv, 'input');
      p3.emit('ctrl:input', { x: 1, y: 1 });
      await nothing;
    });

    // ---------- Status fra TV til mobil ----------
    await step('TV-status sendes bare til riktig kontroller', async () => {
      const got = waitFor(p2, 'state', (s) => s.notice === 'hei to');
      const notToP1 = expectNothing(p1, 'state');
      tv.emit('tv:state', { slot: 1, state: { view: 'play', notice: 'hei to' } });
      await got;
      await notToP1;
    });

    // ---------- Gjenoppkobling ----------
    tv.emit('tv:state', { slot: 0, state: { view: 'play', notice: 'runde 2' } });
    await waitFor(p1, 'state');

    await step('Spiller 1 mister nett: TV-en får beskjed, plassen holdes av', async () => {
      const tvUpdate = waitFor(tv, 'room:players', (l) => l[0].occupied && !l[0].connected);
      p1.disconnect();
      await tvUpdate;
      const res = await emitAck(p3, 'ctrl:join', { room: info.room, playerId: 'spiller-tre' });
      assert.equal(res.error, 'full', 'en fremmed skal ikke få den reserverte plassen');
    });

    let p1b;
    await step('Spiller 1 kommer tilbake med samme ID: samme plass + siste status', async () => {
      p1b = track(await connect(url));
      const lastState = waitFor(p1b, 'state', (s) => s.notice === 'runde 2');
      // Navnet er husket på serveren selv om det ikke sendes med på nytt.
      const tvUpdate = waitFor(tv, 'room:players', (l) => l[0].connected && l[0].name === 'Ola Nordmann');
      const res = await emitAck(p1b, 'ctrl:join', { room: info.room, playerId: 'spiller-en' });
      assert.deepEqual([res.ok, res.slot], [true, 0]);
      await lastState;
      await tvUpdate;
      // Input fra den nye forbindelsen kommer frem som spiller 1
      const got = waitFor(tv, 'input', (m) => m.slot === 0 && m.x === -0.25);
      p1b.emit('ctrl:input', { x: -0.25, y: 0 });
      await got;
    });

    await step('Samme spiller i en ny fane tar over, den gamle får beskjed', async () => {
      const p1c = track(await connect(url));
      const replaced = waitFor(p1b, 'ctrl:replaced');
      const res = await emitAck(p1c, 'ctrl:join', { room: info.room, playerId: 'spiller-en' });
      assert.equal(res.slot, 0);
      await replaced;
      p1b = p1c;
    });

    // ---------- TV-en ----------
    await step('TV-en kan frigjøre en plass (tv:kick), og en ny spiller får den', async () => {
      const kicked = waitFor(p2, 'ctrl:kicked');
      const tvUpdate = waitFor(tv, 'room:players', (l) => !l[1].occupied);
      tv.emit('tv:kick', { slot: 1 });
      await kicked;
      await tvUpdate;
      const res = await emitAck(p3, 'ctrl:join', { room: info.room, playerId: 'spiller-tre' });
      assert.deepEqual([res.ok, res.slot], [true, 1]);
    });

    await step('TV-en lastes på nytt: samme rom med hostToken, mobilene varsles', async () => {
      const hostGone = waitFor(p1b, 'room:host', (m) => m.connected === false);
      tv.disconnect();
      await hostGone;
      const tv2 = track(await connect(url));
      const hostBack = waitFor(p1b, 'room:host', (m) => m.connected === true);
      const again = await emitAck(tv2, 'tv:create', { room: info.room, hostToken: info.hostToken });
      assert.equal(again.room, info.room);
      assert.ok(again.players[0].connected && again.players[1].connected);
      await hostBack;
      // Feil token gir et nytt rom
      const tv3 = track(await connect(url));
      const other = await emitAck(tv3, 'tv:create', { room: info.room, hostToken: 'feil' });
      assert.notEqual(other.room, info.room);
    });

    console.log(`\nAlle ${passed} tester bestått ✔\n`);
  } finally {
    sockets.forEach((s) => s.disconnect());
    await srv.close();
  }
}

main().catch((err) => {
  console.error('\n✗ Test feilet:', err.message);
  console.error(err.stack);
  process.exit(1);
});
