// Test av spillogikken i Lysløype – kjører spillet i Node uten skjerm.
//
// Kjør med:  node test/lysloype-logic.js
const assert = require('assert/strict');
require('../public/shared/players.js');
require('../public/games/shared/gamekit.js');
require('../public/games/lysloype/lysloype.js');

const STEP = 1 / 60;
const def = globalThis.TVGames.lysloype;
const CFG = def.config;

function makeGame() {
  const sent = [{}, {}];
  const matchOverCalls = [];
  const host = {
    width: 1920,
    height: 1080,
    players: globalThis.PLAYER_INFO,
    slots: [0, 1],
    setControllerState(slot, data) { sent[slot] = Object.assign({}, sent[slot], data); },
    matchOver(w) { matchOverCalls.push(w); },
  };
  const game = def.create(host);
  const run = (seconds) => { for (let t = 0; t < seconds; t += STEP) game.update(STEP); };
  return { game, sent, run, d: () => game.debug(), matchOverCalls };
}

function playing() {
  const g = makeGame();
  g.game.startMatch();
  g.run(CFG.countdown + 0.01);
  assert.equal(g.d().state, 'playing');
  return g;
}

const stick = (game, slot, x, y) => game.onInput(slot, { type: 'move', x, y });

// Legger et blått spor på tvers foran rød (rad 18, kolonne 30), slik at rød krasjer først.
function blueWallAhead(s) {
  for (let y = 10; y < 26; y++) s.grid[y * CFG.cols + 30] = 2;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('\nTester spillogikken i Lysløype\n');

test('Nedtelling, så kjører begge fremover med riktig fart', () => {
  const { game, sent, run, d } = makeGame();
  game.startMatch();
  assert.equal(sent[0].actionLabel, 'TURBO');
  const x0 = d().players[0].x;
  run(2.9);
  assert.equal(d().players[0].x, x0, 'står stille under nedtellingen');
  run(0.11);
  run(1);
  const moved = d().players[0].x - x0;
  assert.ok(Math.abs(moved - CFG.speed) <= 1, `flyttet ${moved} ruter på 1 s`);
  assert.ok(d().players[1].x < 61, 'blå kjører mot venstre');
});

test('Joysticken svinger, men rett bakover er ikke lov', () => {
  const { game, run, d } = playing();
  const red = d().players[0];
  stick(game, 0, -1, 0); // bakover
  run(0.3);
  assert.deepEqual([red.dx, red.dy], [1, 0], 'skal fortsatt kjøre mot høyre');
  stick(game, 0, 0, -1); // opp
  run(0.2);
  assert.deepEqual([red.dx, red.dy], [0, -1]);
});

test('To raske svinger (U-sving) blir begge utført', () => {
  const { game, run, d } = playing();
  const red = d().players[0];
  stick(game, 0, 0, -1); // opp …
  stick(game, 0, -1, 0); // … og straks til venstre
  run(0.4);
  assert.deepEqual([red.dx, red.dy], [-1, 0]);
  assert.ok(red.alive);
});

test('Kjører man inn i sitt eget spor, krasjer man', () => {
  const { game, run, d } = playing();
  run(0.5);
  // Tre raske svinger: opp, venstre, ned – den siste går rett inn i eget spor.
  stick(game, 0, 0, -1);
  stick(game, 0, -1, 0);
  stick(game, 0, 0, 1);
  run(0.4);
  assert.equal(d().players[0].alive, false);
  assert.equal(d().roundWinner, 1);
  assert.deepEqual([d().score[0], d().score[1]], [0, 1]);
});

test('Krasj i motstanderens spor: motstanderen vinner runden', () => {
  const { sent, run, d } = playing();
  blueWallAhead(d());
  run(3);
  assert.equal(d().players[0].alive, false, 'rød skal ha krasjet i sporet til blå');
  assert.equal(d().roundWinner, 1);
  assert.match(sent[1].status, /vant runden/);
  assert.match(sent[0].status, /krasjet/);
});

test('Begge krasjer samtidig i veggen: uavgjort, ingen poeng', () => {
  const { run, d } = playing();
  run(8);
  assert.equal(d().roundWinner, -1);
  assert.deepEqual([d().score[0], d().score[1]], [0, 0]);
});

test('TURBO gir mer fart i 1 sekund og har 3 s nedkjøling', () => {
  const { game, sent, run, d } = playing();
  const red = d().players[0];
  const x0 = red.x;
  game.onInput(0, { type: 'button', id: 'action', down: true });
  assert.equal(sent[0].cooldown.totalMs, 3000);
  run(1);
  const moved = red.x - x0;
  assert.ok(moved >= CFG.turboSpeed - 1, `flyttet ${moved} ruter med turbo`);
  const cdBefore = red.turboCd;
  game.onInput(0, { type: 'button', id: 'action', down: true });
  assert.equal(red.turboCd, cdBefore, 'ny turbo under nedkjøling skal ignoreres');
});

test('Først til 3 rundeseire vinner kampen', () => {
  const { game, sent, d, matchOverCalls } = playing();
  // Kjør til spillet når en bestemt tilstand (i stedet for å gjette på sekunder).
  const runUntil = (state) => {
    for (let i = 0; i < 60 * 20 && d().state !== state; i++) game.update(STEP);
  };
  for (let r = 0; r < 3; r++) {
    runUntil('playing');
    blueWallAhead(d());
    runUntil('roundOver');
    assert.equal(d().roundWinner, 1, `runde ${r + 1}`);
    runUntil(r < 2 ? 'countdown' : 'matchOver');
  }
  assert.equal(d().state, 'matchOver');
  assert.deepEqual(matchOverCalls, [1]);
  assert.equal(sent[1].result, 'win');
  assert.equal(sent[0].result, 'lose');
  game.startMatch();
  assert.deepEqual([d().score[0], d().score[1]], [0, 0]);
});

console.log(`\nAlle ${passed} lysløype-tester bestått ✔\n`);
