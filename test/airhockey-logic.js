// Test av spillogikken i Airhockey – kjører spillet i Node uten skjerm.
//
// Kjør med:  node test/airhockey-logic.js
const assert = require('assert/strict');
require('../public/shared/players.js');
require('../public/games/shared/gamekit.js');
require('../public/games/airhockey/airhockey.js');

const STEP = 1 / 60;
const def = globalThis.TVGames.airhockey;
const CFG = def.config;
const CX = (CFG.left + CFG.right) / 2;
const CY = (CFG.top + CFG.bottom) / 2;

function makeGame() {
  const sent = [{}, {}];
  const matchOverCalls = [];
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

// Hopper over nedtellingen.
function playing() {
  const g = makeGame();
  g.game.startMatch();
  g.run(CFG.countdown + 0.05);
  assert.equal(g.d().state, 'playing');
  return g;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('\nTester spillogikken i Airhockey\n');

test('Nedtelling før start, pucken ligger stille i midten', () => {
  const { game, sent, run, d } = makeGame();
  game.startMatch();
  assert.equal(d().state, 'countdown');
  assert.equal(sent[0].canAct, false);
  assert.equal(sent[0].actionLabel, 'SKUDD');
  run(2);
  assert.deepEqual([d().puck.x, d().puck.y], [CX, CY]);
  run(1.1);
  assert.equal(d().state, 'playing');
});

test('Køllen holder seg på egen halvdel og innenfor vantet', () => {
  const { game, run, d } = playing();
  game.onInput(0, { type: 'move', x: 1, y: -1 }); // rød prøver å krysse midtlinjen
  game.onInput(1, { type: 'move', x: 1, y: 1 });  // blå mot hjørnet
  d().puck.y = CFG.bottom - 40; // pucken ut av veien
  d().puck.x = CX + 400;
  run(2);
  const [red, blue] = d().mallets;
  assert.ok(red.x <= CX - CFG.malletR + 0.01, `rød x=${red.x}`);
  assert.ok(red.y >= CFG.top + CFG.malletR - 0.01);
  assert.ok(blue.x <= CFG.right - CFG.malletR + 0.01);
  assert.ok(blue.y <= CFG.bottom - CFG.malletR + 0.01);
});

test('Køllen treffer pucken, og pucken får fart (aldri over maks)', () => {
  const { game, run, d } = playing();
  const red = d().mallets[0];
  red.x = CX - 300; red.y = CY;
  d().puck.x = CX - 200; d().puck.y = CY;
  game.onInput(0, { type: 'move', x: 1, y: 0 });
  game.onInput(0, { type: 'button', id: 'action', down: true });
  run(0.15);
  const p = d().puck;
  assert.ok(p.vx > 800, `puckfart ${p.vx.toFixed(0)}`);
  assert.ok(Math.hypot(p.vx, p.vy) <= CFG.puckMax + 1);
});

test('En rask puck går ikke gjennom køllen (delsteg)', () => {
  const { run, d } = playing();
  const blue = d().mallets[1];
  blue.x = CX + 400; blue.y = CY;
  d().puck.x = CX + 200; d().puck.y = CY; d().puck.vx = CFG.puckMax; d().puck.vy = 0;
  run(0.2);
  assert.ok(d().puck.vx < 0, 'pucken skal sprette tilbake');
  assert.ok(d().puck.x < blue.x, 'pucken skal være foran køllen');
});

test('SKUDD har 1 s nedkjøling, og mobilen får beskjed', () => {
  const { game, sent, run, d } = playing();
  game.onInput(1, { type: 'button', id: 'action', down: true });
  const m = d().mallets[1];
  assert.ok(m.shotT > 0);
  assert.equal(sent[1].cooldown.totalMs, 1000);
  m.shotT = 0;
  const cd = m.shotCd;
  game.onInput(1, { type: 'button', id: 'action', down: true });
  assert.equal(m.shotT, 0, 'nytt skudd under nedkjøling skal ignoreres');
  assert.equal(m.shotCd, cd);
  run(1.05);
  assert.equal(sent[1].cooldown, null);
});

test('Pucken spretter i vantet utenfor målåpningen', () => {
  const { run, d } = playing();
  const p = d().puck;
  d().mallets[0].y = CFG.bottom - 100; // ut av veien
  p.x = CFG.left + 100; p.y = CFG.top + 60; p.vx = -900; p.vy = 0;
  run(0.3);
  assert.equal(d().state, 'playing', 'ikke mål');
  assert.ok(p.vx > 0, 'pucken skal sprette tilbake');
});

test('Mål i høyre mål gir rød poeng, og blå får pucken etterpå', () => {
  const { sent, run, d } = playing();
  d().mallets[1].y = CFG.top + 80; // blå er ute av posisjon
  const p = d().puck;
  p.x = CFG.right - 120; p.y = CY; p.vx = 1200; p.vy = 0;
  run(0.3);
  assert.equal(d().state, 'goal');
  assert.deepEqual(d().score, [1, 0]);
  assert.match(sent[0].status, /MÅL/);
  run(CFG.goalPause + 0.05);
  assert.equal(d().state, 'playing');
  assert.ok(d().puck.x > CX, 'pucken skal ligge på blå sin side');
  assert.equal(d().puck.vx, 0);
});

test('Treg puck i målåpningen glir helt inn (blir ikke liggende)', () => {
  const { run, d } = playing();
  d().mallets[0].y = CFG.top + 80;
  const p = d().puck;
  p.x = CFG.left - 2; p.y = CY; p.vx = -5; p.vy = 0;
  run(1);
  assert.deepEqual(d().score, [0, 1]);
});

test('Først til 5 mål vinner kampen', () => {
  const { sent, run, d, matchOverCalls } = playing();
  for (let i = 0; i < CFG.winScore; i++) {
    d().mallets[0].y = CFG.top + 80;
    const p = d().puck;
    p.x = CFG.left + 80; p.y = CY; p.vx = -1500; p.vy = 0;
    run(0.3);
    run(CFG.goalPause + 0.05);
  }
  assert.deepEqual(d().score, [0, 5]);
  assert.equal(d().state, 'matchOver');
  assert.deepEqual(matchOverCalls, [1]);
  assert.equal(sent[1].result, 'win');
  assert.equal(sent[0].result, 'lose');
});

test('Anti-stopp: en puck som står fast i et hjørne legges i midten', () => {
  const { game, d } = playing();
  const p = d().puck;
  p.x = CFG.left + CFG.puckR; p.y = CFG.bottom - CFG.puckR; p.vx = 0; p.vy = 0;
  // Rød presser pucken inn i hjørnet hele tiden
  for (let i = 0; i < 60 * (CFG.stallTime * 2 + 0.5); i++) {
    game.onInput(0, { type: 'move', x: -0.7, y: 0.7 });
    game.update(STEP);
  }
  assert.ok(Math.hypot(p.x - CX, p.y - CY) < 200, `pucken skal være lagt i midten (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`);
});

// En enkel bot: går bak pucken når den er på egen halvdel og skyter, ellers forsvarer den målet.
function bot(game, slot, m, p) {
  const dir = slot === 0 ? 1 : -1;
  const mine = slot === 0 ? p.x < CX + 60 : p.x > CX - 60;
  const tx = mine ? p.x - dir * 70 : (slot === 0 ? CFG.left + 150 : CFG.right - 150);
  const ty = p.y;
  const dx = tx - m.x;
  const dy = ty - m.y;
  const dist = Math.hypot(dx, dy) || 1;
  game.onInput(slot, { type: 'move', x: dist > 10 ? dx / dist : 0, y: dist > 10 ? dy / dist : 0 });
  if (mine && Math.hypot(p.x - m.x, p.y - m.y) < 150 && (p.x - m.x) * dir > 0) {
    game.onInput(slot, { type: 'button', id: 'action', down: true });
  }
}

test('Simulerte kamper mellom to boter blir alltid ferdige (ingen fastlåst puck)', () => {
  for (let match = 0; match < 5; match++) {
    const { game, d, matchOverCalls } = playing();
    for (let i = 0; i < 60 * 180 && d().state !== 'matchOver'; i++) {
      const s = d();
      bot(game, 0, s.mallets[0], s.puck);
      bot(game, 1, s.mallets[1], s.puck);
      game.update(STEP);
    }
    assert.equal(d().state, 'matchOver', `kamp ${match + 1} ble ikke ferdig (${d().score.join('-')})`);
    assert.equal(matchOverCalls.length, 1);
  }
});

console.log(`\nAlle ${passed} airhockey-tester bestått ✔\n`);
