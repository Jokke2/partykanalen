// Test av portalen (tv/portal.js) – flyten start → meny → intro → spill → etter kampen.
// Bruker enkle "stub"-spill, så vi tester portalen og ikke spillene.
//
// Kjør med:  node test/portal-logic.js
const assert = require('assert/strict');
require('../public/shared/players.js');
require('../public/tv/portal.js');

// Et lite falskt spill som husker hva portalen gjør med det.
function stubGame(id, minPlayers, maxPlayers) {
  const def = {
    id, title: id.toUpperCase(), tagline: 'test', minPlayers, maxPlayers,
    instances: [],
    create(host) {
      const g = {
        host, started: 0, updates: 0, inputs: [], destroyed: false,
        startMatch() { this.started++; },
        update() { this.updates++; },
        render() {},
        onInput(slot, msg) { this.inputs.push({ slot, msg }); },
        destroy() { this.destroyed = true; },
      };
      def.instances.push(g);
      return g;
    },
  };
  return def;
}

function setup() {
  const games = [stubGame('alfa', 2, 2), stubGame('beta', 3, 4), stubGame('gamma', 1, 2)];
  const sent = [null, null];
  const kicked = [];
  const portal = globalThis.createPortal({
    games,
    maxPlayers: 2,
    playerInfo: globalThis.PLAYER_INFO,
    send(slot, state) { sent[slot] = state; },
    kick(slot) { kicked.push(slot); },
  });
  // Hjelper: sett spillerlisten slik serveren sender den.
  const players = (a, b) => {
    portal.setPlayers([Object.assign({ slot: 0, occupied: false, connected: false, name: '' }, a),
      Object.assign({ slot: 1, occupied: false, connected: false, name: '' }, b)]);
    portal.flushNow();
  };
  const press = (slot, id, value) => {
    portal.input({ slot, type: 'button', id, down: true, value });
    portal.flushNow();
  };
  return { portal, games, sent, kicked, players, press };
}

const ON = (name) => ({ occupied: true, connected: true, name: name || '' });
const OFF = (name) => ({ occupied: true, connected: false, name: name || '' });

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('\nTester portalen (Partykanalen)\n');

test('Første spiller blir leder og blir bedt om å skrive navn', () => {
  const { portal, sent, players } = setup();
  players(ON(), {});
  assert.equal(portal.leader, 0);
  assert.equal(sent[0].view, 'name');
  assert.equal(sent[0].leader, true);
});

test('Med navn: venterom, og bare lederen kan starte når alle har navn', () => {
  const { portal, sent, players, press } = setup();
  players(ON('Ola'), ON());
  assert.equal(sent[0].view, 'lobby');
  assert.equal(sent[0].canStart, false, 'spiller 2 har ikke navn ennå');
  assert.equal(sent[1].view, 'name');
  press(0, 'start');
  assert.equal(portal.phase, 'start');

  players(ON('Ola'), ON('Kari'));
  assert.equal(sent[0].canStart, true);
  assert.equal(sent[1].canStart, false);
  assert.match(sent[1].notice, /Ola/);
  press(1, 'start'); // ikke leder
  assert.equal(portal.phase, 'start');
  press(0, 'start');
  assert.equal(portal.phase, 'menu');
  assert.equal(sent[0].view, 'menu');
  assert.equal(sent[1].view, 'menu');
});

test('Menyen viser hvilke spill som kan velges, og bare lederen velger', () => {
  const { portal, sent, players, press } = setup();
  players(ON('Ola'), ON('Kari'));
  press(0, 'start');
  const menu = sent[0].menu;
  assert.deepEqual(menu.games.map((g) => g.enabled), [true, false, true]);
  assert.equal(menu.games[1].reason, 'Trenger 3 spillere');

  press(1, 'menu-select', 2); // ikke leder
  assert.equal(portal.menuIndex, 0);
  press(0, 'menu-select', 2);
  assert.equal(portal.menuIndex, 2);
  assert.equal(sent[1].menu.selected, 2, 'de andre ser hva lederen velger');

  press(0, 'menu-confirm', 1); // spill som krever 3 spillere
  assert.equal(portal.phase, 'menu', 'kan ikke starte et spill med for få spillere');
});

test('Valgt spill: intro, alle trykker KLAR, så starter kampen', () => {
  const { portal, games, sent, players, press } = setup();
  players(ON('Ola'), ON('Kari'));
  press(0, 'start');
  press(0, 'menu-confirm', 0);
  assert.equal(portal.phase, 'intro');
  assert.equal(games[0].instances.length, 1);
  assert.equal(sent[0].view, 'ready');
  assert.equal(sent[0].readyLabel, 'KLAR');
  assert.equal(sent[0].canBack, true);
  assert.equal(sent[1].canBack, false);
  const g = games[0].instances[0];
  assert.equal(g.host.players[0].name, 'Ola', 'spillet får navnene');

  press(0, 'ready');
  assert.equal(portal.phase, 'intro');
  assert.match(sent[0].notice, /Kari/);
  press(1, 'ready');
  assert.equal(portal.phase, 'game');
  assert.equal(g.started, 1);
  assert.equal(sent[0].view, 'play');
  assert.equal(sent[0].canExit, true);
});

function inGame() {
  const t = setup();
  t.players(ON('Ola'), ON('Kari'));
  t.press(0, 'start');
  t.press(0, 'menu-confirm', 0);
  t.press(0, 'ready');
  t.press(1, 'ready');
  t.game = t.games[0].instances[0];
  return t;
}

test('Under spillet går joystick og spillknapp videre til spillet', () => {
  const { portal, game } = inGame();
  portal.input({ slot: 1, type: 'move', x: 0.5, y: 0 });
  portal.input({ slot: 0, type: 'button', id: 'action', down: true });
  assert.equal(game.inputs.length, 2);
  portal.frame(0.1);
  assert.ok(game.updates >= 5, 'spillet oppdateres med fast tidssteg');
});

test('Frakobling midt i spillet: pause, og fortsett etter nedtelling', () => {
  const { portal, game, sent, players } = inGame();
  players(ON('Ola'), OFF('Kari'));
  assert.equal(portal.frozen, true);
  assert.equal(portal.pausedFor, 1);
  assert.match(sent[0].notice, /Venter på Kari/);
  const before = game.updates;
  portal.frame(1);
  assert.equal(game.updates, before, 'spillet står stille under pausen');
  portal.input({ slot: 0, type: 'button', id: 'action', down: true });
  assert.equal(game.inputs.filter((i) => i.msg.id === 'action').length, 0, 'knapper ignoreres under pause');

  players(ON('Ola'), ON('Kari'));
  assert.equal(portal.frozen, true, 'nedtelling før spillet fortsetter');
  portal.flushNow();
  assert.match(sent[1].notice, /Fortsetter om 3/);
  for (let i = 0; i < 13; i++) portal.frame(0.25); // frame() tar maks 0,25 s om gangen
  assert.equal(portal.frozen, false);
  portal.frame(0.1);
  assert.ok(game.updates > before);
  assert.equal(portal.phase, 'game', 'ingen plass ble frigjort under kampen');
});

test('Lederen kan avslutte spillet og gå tilbake til menyen', () => {
  const { portal, game, press } = inGame();
  press(1, 'exit');
  assert.equal(portal.phase, 'game', 'bare lederen kan avslutte');
  press(0, 'exit');
  assert.equal(portal.phase, 'menu');
  assert.equal(game.destroyed, true);
  assert.equal(portal.current, null);
});

test('Etter kampen: SPILL IGJEN fra begge gir ny kamp, lederen kan velge nytt spill', () => {
  const { portal, game, sent, press } = inGame();
  game.host.setControllerState(0, { status: 'DU VANT' });
  game.host.matchOver(0);
  portal.flushNow();
  assert.equal(portal.phase, 'postgame');
  assert.equal(sent[0].readyLabel, 'SPILL IGJEN');
  assert.equal(sent[0].game.status, 'DU VANT');
  press(0, 'ready');
  press(1, 'ready');
  assert.equal(portal.phase, 'game');
  assert.equal(game.started, 2);

  game.host.matchOver(1);
  press(0, 'back');
  assert.equal(portal.phase, 'menu');
});

test('Gammelt spill kan ikke påvirke portalen etter at det er lukket', () => {
  const { portal, game, press } = inGame();
  press(0, 'exit');
  game.host.matchOver(0);
  assert.equal(portal.phase, 'menu');
});

test('Lederen mister kontakten i menyen: den andre blir leder', () => {
  const { portal, sent, players, press } = setup();
  players(ON('Ola'), ON('Kari'));
  press(0, 'start');
  players(OFF('Ola'), ON('Kari'));
  assert.equal(portal.leader, 1);
  assert.equal(sent[1].leader, true);
  players(ON('Ola'), ON('Kari'));
  assert.equal(portal.leader, 1, 'lederen beholder rollen når den gamle kommer tilbake');
});

test('Utenfor kamp frigjøres plassen etter 30 s frakoblet', () => {
  const { portal, kicked, players, press } = setup();
  players(ON('Ola'), ON('Kari'));
  press(0, 'start');
  players(ON('Ola'), OFF('Kari'));
  portal.frame(0.25);
  for (let i = 0; i < 120; i++) portal.frame(0.25);
  assert.deepEqual(kicked, [1]);
  players(ON('Ola'), {});
  assert.equal(portal.players[1].occupied, false);
});

test('Spiller forsvinner helt i intro: tilbake til menyen', () => {
  const { portal, players, press } = setup();
  players(ON('Ola'), ON('Kari'));
  press(0, 'start');
  press(0, 'menu-confirm', 0);
  assert.equal(portal.phase, 'intro');
  players(ON('Ola'), {});
  assert.equal(portal.phase, 'menu');
});

console.log(`\nAlle ${passed} portaltester bestått ✔\n`);
