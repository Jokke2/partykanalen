// Test av spillogikken i Sumo Arena – kjører spillet i Node uten skjerm.
// Sjekker nedtelling, bevegelse, makshastighet, dytt med nedkjøling,
// kollisjon, fall, poeng, uavgjort, krymping og kampslutt.
//
// Kjør med:  node test/sumo-logic.js
const assert = require('assert/strict');
require('../public/shared/players.js');
require('../public/games/shared/gamekit.js');
require('../public/games/sumo/sumo.js');

const STEP = 1 / 60;
const def = globalThis.TVGames.sumo;
const CFG = def.config;

function makeGame() {
  const sent = [{}, {}];
  let matchOverCalls = [];
  const host = {
    width: 1920,
    height: 1080,
    players: globalThis.PLAYER_INFO,
    setControllerState(slot, data) { sent[slot] = Object.assign({}, sent[slot], data); },
    matchOver(w) { matchOverCalls.push(w); },
  };
  const game = def.create(host);
  const run = (seconds) => { for (let t = 0; t < seconds; t += STEP) game.update(STEP); };
  return { game, sent, run, d: () => game.debug(), matchOverCalls };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('\nTester spillogikken i Sumo Arena\n');

test('Nedtelling 3-2-1 før runden, ingen bevegelse imens', () => {
  const { game, sent, run, d } = makeGame();
  game.startMatch();
  assert.equal(d().state, 'countdown');
  assert.equal(sent[0].canAct, false);
  game.onInput(0, { type: 'move', x: 1, y: 0 });
  const x0 = d().players[0].x;
  run(2.9);
  assert.equal(d().players[0].x, x0, 'kula skal stå stille under nedtellingen');
  run(0.2);
  assert.equal(d().state, 'playing');
  assert.equal(sent[0].canAct, true);
});

test('Joystick gir akselerasjon, men aldri mer enn makshastighet', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  game.onInput(0, { type: 'move', x: 0, y: 1 }); // nedover, bort fra motstanderen
  run(0.05);
  const early = Math.hypot(d().players[0].vx, d().players[0].vy);
  run(0.4);
  const p = d().players[0];
  const speed = Math.hypot(p.vx, p.vy);
  assert.ok(speed > early, 'farten skal øke');
  assert.ok(speed <= CFG.maxSpeed + 0.001, `fart ${speed} over maks`);
  game.onInput(0, { type: 'move', x: 0, y: 0 });
  run(1);
  assert.ok(Math.hypot(p.vx, p.vy) < 50, 'friksjonen skal bremse kula');
});

test('DYTT gir fart i joystick-retningen og har 1,5 s nedkjøling', () => {
  const { game, sent, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  const p = d().players[1];
  p.x = 960; // midt på, så dyttet ikke tar kula utfor kanten
  d().players[0].x = 700;
  game.onInput(1, { type: 'move', x: 0, y: -1 });
  game.onInput(1, { type: 'button', id: 'action', down: true });
  game.onInput(1, { type: 'move', x: 0, y: 0 });
  assert.ok(p.vy < -CFG.pushImpulse * 0.9, 'dyttet skal gå oppover');
  assert.ok(p.pushActive > 0);
  assert.ok(sent[1].cooldown && sent[1].cooldown.totalMs === 1500, 'mobilen får nedkjølingen');
  const vyAfter = p.vy;
  game.onInput(1, { type: 'button', id: 'action', down: true }); // for tidlig
  assert.equal(p.vy, vyAfter, 'nytt dytt skal ikke virke under nedkjøling');
  run(1.55);
  assert.equal(sent[1].cooldown, null, 'mobilen får beskjed om at dyttet er klart');
});

test('DYTT uten joystick bruker retningen kula ser', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  game.onInput(0, { type: 'button', id: 'action', down: true });
  assert.ok(d().players[0].vx > CFG.pushImpulse * 0.9, 'rød ser mot høyre ved start');
});

test('Elastisk kollisjon: farten overføres til motstanderen', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  const [a, b] = d().players;
  a.x = 860; a.y = 600; a.vx = 400; a.vy = 0;
  b.x = 960; b.y = 600; b.vx = 0; b.vy = 0;
  run(STEP * 4);
  assert.ok(b.vx > 250, `motstanderen skal få fart (fikk ${b.vx.toFixed(0)})`);
  assert.ok(a.vx < 100, 'den som traff mister farten');
});

test('Aktivt dytt i kollisjonen gir ekstra kraft', () => {
  const plain = makeGame();
  const pushed = makeGame();
  for (const g of [plain, pushed]) {
    g.game.startMatch();
    g.run(3.1);
    const [a, b] = g.d().players;
    a.x = 880; a.y = 600; a.vx = 0; a.vy = 0;
    b.x = 980; b.y = 600; b.vx = 0; b.vy = 0;
  }
  plain.d().players[0].vx = CFG.pushImpulse; // samme fart, men ikke "aktivt dytt"
  pushed.game.onInput(0, { type: 'button', id: 'action', down: true });
  plain.run(0.1);
  pushed.run(0.1);
  const vPlain = plain.d().players[1].vx;
  const vPushed = pushed.d().players[1].vx;
  assert.ok(vPushed > vPlain + 300, `dytt: ${vPushed.toFixed(0)} vs uten: ${vPlain.toFixed(0)}`);
});

test('Kula faller når midten er utenfor kanten, og den andre vinner runden', () => {
  const { game, sent, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  const blue = d().players[1];
  blue.x = 960 + CFG.arenaRadius + 1; // midten er så vidt utenfor
  run(STEP * 2);
  assert.equal(d().state, 'roundOver');
  assert.ok(blue.falling);
  assert.deepEqual(d().score, [1, 0]);
  assert.match(sent[0].status, /vant runden/);
  assert.match(sent[1].status, /falt/);
  run(CFG.roundOverTime + 0.1);
  assert.equal(d().state, 'countdown');
  assert.equal(d().round, 2);
  assert.equal(d().players[1].falling, false, 'ny runde: kula er tilbake');
});

test('Halvveis over kanten er IKKE nok til å falle', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  d().players[1].x = 960 + CFG.arenaRadius - 5;
  run(STEP);
  assert.equal(d().state, 'playing');
});

test('Begge faller samtidig: uavgjort, ingen poeng', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  d().players[0].x = 960 - CFG.arenaRadius - 10;
  d().players[1].x = 960 + CFG.arenaRadius + 10;
  run(STEP);
  assert.equal(d().roundWinner, -1);
  assert.deepEqual(d().score, [0, 0]);
});

test('Plattformen krymper etter ca. 15 sekunder', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  run(3.1);
  run(14);
  assert.equal(d().arenaR, CFG.arenaRadius);
  run(5);
  assert.ok(d().arenaR < CFG.arenaRadius - 20, `radius ${d().arenaR}`);
  run(120);
  assert.ok(d().arenaR >= CFG.arenaMinRadius);
});

test('Først til 3 rundeseire vinner kampen, og ny kamp nullstiller', () => {
  const { game, sent, run, d, matchOverCalls } = makeGame();
  game.startMatch();
  for (let r = 0; r < 3; r++) {
    run(3.1);
    d().players[0].x = 960 - CFG.arenaRadius - 10; // rød faller -> blå vinner
    run(STEP);
    if (r < 2) run(CFG.roundOverTime + 0.1);
  }
  assert.deepEqual(d().score, [0, 3]);
  run(CFG.roundOverTime + 0.1);
  assert.equal(d().state, 'matchOver');
  assert.equal(d().matchWinner, 1);
  assert.deepEqual(matchOverCalls, [1]);
  assert.equal(sent[1].result, 'win');
  assert.equal(sent[0].result, 'lose');

  game.startMatch();
  assert.deepEqual(d().score, [0, 0]);
  assert.equal(d().round, 1);
  assert.equal(d().state, 'countdown');
});

test('Simulert kamp: en spiller som jager og dytter vinner over en passiv', () => {
  const { game, run, d } = makeGame();
  game.startMatch();
  for (let i = 0; i < 60 * 120 && d().state !== 'matchOver'; i++) {
    const [a, b] = d().players;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const m = Math.hypot(dx, dy) || 1;
    game.onInput(0, { type: 'move', x: dx / m, y: dy / m });
    if (m < 160) game.onInput(0, { type: 'button', id: 'action', down: true });
    game.update(STEP);
  }
  assert.equal(d().state, 'matchOver', 'kampen skal bli ferdig');
  assert.equal(d().matchWinner, 0);
});

console.log(`\nAlle ${passed} spilltester bestått ✔\n`);
