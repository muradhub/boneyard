// Runs matches: turns, AI calls, plates, results. Rules live in engine.js, visuals behind table.js.
import { Round, shuffledDeck, endsSum } from './engine.js';
import { legalMask, twin } from './encoder.js';
import { TILES, TEAMS, SEATS, FIVES, moveOf, tileOf, endOf } from './tiles.js';
import { Table } from './table.js';
import { audio, setSound, sound } from './sound.js';
import { setMusic } from './music.js';
import { club } from './players.js';

const $ = (s, root = document) => root.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const face = (t) => TILES[t].join('-');
const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const settings = load('boneyard.settings', { time: 'noon', tiles: 'ebony', pace: '1', sound: 'on', music: 'on', graphics: 'auto' });
const setup = load('boneyard.setup', { table: '0', variant: '0', target: '100' });
// Everyone at the table has a level of their own: level1 is Vera's. There used to be one `level` for all.
for (const k of ['level1', 'level2', 'level3']) setup[k] ??= setup.level ?? 'shark';
const record = load('boneyard.record', {});

const RULE_NOTES = [
  'Can’t play? Draw from the boneyard until you can.',
  'No drawing. If you can’t play, you knock.',
  'Open ends adding up to a multiple of five score. The first double opens four ways.',
];
const LEVEL_NOTES = {
  rookie: 'Drops its heaviest tile and blunders now and then.',
  regular: 'Plays sound club-room dominoes from hand-written rules.',
  shark: 'The trained network, playing its best move.',
  master: 'The network, plus looking ahead through deals it imagines.',
};
const PEOPLE = ['You', 'Vera', 'Otto', 'Nilo'];
const LEVEL_NAMES = { rookie: 'Rookie', regular: 'Regular', shark: 'Shark', master: 'Master' };
const SIDES = ['left', 'right', 'top', 'bottom'];
const WHERE = { 2: ['you', 'top'], 3: ['you', 'left', 'right'], 4: ['you', 'left', 'top', 'right'] };

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
// For the screenshot and timing scripts, which run on this computer. Never on the published page.
const test = location.hostname === 'localhost' && new URLSearchParams(location.search);
const table = new Table($('#table'), { calm, here: test && test.has('here') });
table.on.failed = () => {
  document.body.insertAdjacentHTML('beforeend', '<p class="fatal">Boneyard draws its table with WebGL, which this browser has turned off.</p>');
};
table.on.sound = (n) => match?.live && sound(n);
table.on.reach = (px) => document.body.style.setProperty('--hand', `${Math.round(px)}px`);
table.on.soft = () => { $('#soft-note').hidden = false; };
table.on.choose = () => prompt('Which end? Pick a yellow space.', 2600);

// ------------------------------------------------------------------ AI
const worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let ticket = 0, dead = false, trouble = '';
worker.onmessage = ({ data }) => {
  if (data.type === 'move') {
    waiting.get(data.id)?.done(data);
    waiting.delete(data.id);
  } else if (data.type === 'failed') {
    trouble = 'The trained network did not load, so every opponent plays from hand-written rules.';
    showLevels();
  }
};
// A worker script that fails to load (or crashes) fires `error`, not a message. Without this,
// every pending and future AI turn would wait forever.
worker.onerror = () => {
  dead = true;
  trouble = 'The AI worker stopped, so every opponent plays from hand-written rules.';
  showLevels();
  for (const { view, done } of waiting.values()) done({ action: club(view) });
  waiting.clear();
};
/** Sends only what the seat may legally know. */
const ask = (view, level) => new Promise((done) => {
  if (dead) return done({ action: club(view) });
  waiting.set(++ticket, { view, done });
  worker.postMessage({ id: ticket, level, view });
});

// ------------------------------------------------------------------ plates
function seatPlates(m) {
  $('#seats').innerHTML = '';
  $('#seats').dataset.n = m.n;
  m.plates = m.where.map((where, s) => {
    const el = document.createElement('div');
    el.className = 'seat';
    el.dataset.where = where;
    const color = m.teams ? ['--you', '--s1'][s % 2] : ['--you', '--s1', '--s2', '--s3'][s];
    el.style.setProperty('--c', `var(${color})`);
    const level = s ? ` <small>${LEVEL_NAMES[m.levels[s - 1]]}</small>` : '';
    el.innerHTML = `<span class="name">${PEOPLE[s]}${level}</span><span class="score">0</span>
      <span class="left"></span><span class="goal">of ${m.target}</span>
      <span class="track"><i></i></span><span class="say" aria-hidden="true"></span>`;
    $('#seats').append(el);
    return el;
  });
}
const sideOf = (m, s) => (m.teams ? s % 2 : s);
const total = (m, s, r = m.round) => {
  const live = (k) => m.scores[k] + (r && !m.banked ? r.points[k] : 0);
  return m.teams ? live(s) + live((s + 2) % 4) : live(s);
};
function refresh(m) {
  if (!m.plates) return;
  m.plates.forEach((el, s) => {
    const n = m.round.hands[s].length, pts = total(m, s);
    $('.score', el).textContent = pts;
    $('.left', el).textContent = `${n} ${n === 1 ? 'tile' : 'tiles'}${m.teams && s === 2 ? ', partner' : ''}`;
    $('.track i', el).style.transform = `scaleX(${Math.min(1, pts / m.target)})`;
    el.toggleAttribute('data-turn', !m.round.over && m.round.cur === s);
  });
}
function say(m, s, text) {
  const el = m.plates && $('.say', m.plates[s]);
  if (!el) return;
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(el.timer);
  el.timer = setTimeout(() => el.classList.remove('on'), 1500 / table.speed + 400);
}
/** 'a, b and c' */
const list = (items, word) => (items.length < 2 ? `${items[0]}` : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`);
/** What happened at the table, in words, for screen readers. Uses public information only. */
function narrate(m, e) {
  const who = PEOPLE[e.seat], you = e.seat === 0, { round } = m;
  const ends = `Open ends ${list(round.ends, 'and')}.`;
  let text;
  if (e.type === 'play') {
    text = round.nPlayed === 1 ? `${who} led ${face(e.tile)}.`
      : `${who} played ${face(e.tile)} on the ${SIDES[e.side]} end. ${ends}`;
  } else if (e.type === 'draw') {
    text = you ? `You drew ${e.tiles.map(face).join(', ')}.`
      : `${who} drew ${e.tiles.length} ${e.tiles.length === 1 ? 'tile' : 'tiles'}.`;
  } else if (e.type === 'pass') text = `${who} knocked.`;
  else if (e.type === 'score') text = `${who} scored ${e.points}.`;
  else return;
  const log = $('#log'), line = document.createElement('p');
  line.textContent = text;
  log.append(line);
  while (log.childElementCount > 8) log.firstElementChild.remove();
}
function prompt(text, ms = 0) {
  const el = $('#prompt');
  if (text) el.textContent = text;
  el.classList.toggle('on', Boolean(text));
  clearTimeout(el.timer);
  if (ms) el.timer = setTimeout(() => el.classList.remove('on'), ms);
}

// ------------------------------------------------------------------ their read of your hand
let readOpen = false, lastRead = null;
function showRead() {
  $('#read').hidden = !readOpen;
  $('#btn-read').setAttribute('aria-pressed', readOpen);
  if (!readOpen) return;
  const m = match, { odds, seat } = lastRead ?? {};
  $('#read h2').textContent = odds ? `What ${PEOPLE[seat]} thinks you hold` : 'What they think you hold';
  $('#read .note').textContent = odds
    ? 'Worked out from play alone. Outlined tiles are the ones you really have.'
    : 'Fills in after the first opponent has played.';
  const mine = new Set(m.round.hands[0]), gone = new Set(m.round.playedBy.flat());
  $('#read .grid').innerHTML = TILES.map(([a, b], t) => {
    const p = gone.has(t) ? 0 : odds?.[t] ?? 0;
    const cls = [gone.has(t) && 'gone', mine.has(t) && 'mine', p > 0.55 && 'strong'].filter(Boolean).join(' ');
    return `<span class="cell ${cls}" style="--p:${p.toFixed(2)}" title="${a}-${b}: ${Math.round(p * 100)}%">${a}·${b}</span>`;
  }).join('');
}

// ------------------------------------------------------------------ match flow
let match = null;
const over = (m) => m !== match;

async function runMatch(options) {
  const m = (match = {
    ...options, n: SEATS[options.table], teams: options.table === TEAMS, scores: [], banked: false,
    where: WHERE[SEATS[options.table]], agree: [0, 0], hints: 0, allHints: 0,
  });
  m.scores = new Array(m.n).fill(0);
  let starter = Math.floor(Math.random() * m.n);
  for (;;) {
    const round = (m.round = new Round({ variant: m.variant, table: m.table, deck: shuffledDeck(), starter, cross: m.variant === FIVES }));
    m.banked = false;
    m.agree = [0, 0];
    m.hints = 0;
    lastRead = null;
    if (m.live && !m.plates) seatPlates(m);
    refresh(m);
    showReadIfLive(m);
    // Let the browser paint the plates and buttons first: the graphics chip does one thing at a time.
    if (m.live) await wait(160);
    if (over(m)) return;
    await table.deal({
      hand: round.hands[0], yard: round.yard, cross: Boolean(round.cross),
      racks: round.hands.slice(1).map((tiles, i) => ({ tiles, where: m.where[i + 1] })),
    });
    if (over(m)) return;
    if (m.live) prompt(starter === 0 ? 'You lead. Play any tile.' : `${PEOPLE[starter]} leads.`, 1800);
    while (!round.over) {
      refresh(m);
      const action = round.cur === 0 && m.live ? await yourMove(m) : await theirMove(m);
      if (over(m)) return;
      await show(m, round.play(tileOf(action), endOf(action)));
      if (over(m)) return;
    }
    refresh(m);
    await table.reveal();
    if (over(m)) return;
    round.points.forEach((p, s) => { m.scores[s] += p; });
    m.banked = true;
    refresh(m);
    if (round.winner >= 0) starter = round.winner;
    const [best, second] = [...new Array(m.teams ? 2 : m.n).keys()].map((s) => total(m, s)).sort((a, b) => b - a);
    const finished = best >= m.target && best > second; // level at the top: play another round
    if (!m.live) {
      await wait(2600);
      if (finished) m.scores.fill(0);
    } else {
      await result(m, finished);
      if (over(m)) return;
      if (finished) {
        m.scores.fill(0);
        m.allHints = 0;
        starter = Math.floor(Math.random() * m.n);
      }
    }
    if (over(m)) return;
  }
}
const showReadIfLive = (m) => m.live && showRead();

async function theirMove(m) {
  const { round } = m, seat = round.cur, t0 = performance.now();
  const level = m.live ? m.levels[seat - 1] : 'shark';
  const reply = await ask(round.view(), level);
  if (over(m)) return 0;
  if (m.live && reply.read) {
    lastRead = { seat, odds: reply.read[(m.n - seat) % m.n - 1] };
    showRead();
  }
  // Master takes longer over harder choices. An uneven pause keeps that from telling how many moves it had.
  const least = (!m.live ? 900 : level === 'master' ? 620 + Math.random() * 700 : 620) / table.speed;
  await wait(Math.max(0, least - (performance.now() - t0)));
  return reply.action;
}

function yourMove(m) {
  const { round } = m, view = round.view();
  const options = new Map(round.hands[0].map((t) => [t, round.sides(t)]).filter(([, s]) => s.length));
  table.allow(options);
  if (m.variant === FIVES && round.nPlayed) {
    prompt(`Your turn. Ends add up to ${endsSum(view.ends, view.endDouble, round.nPlayed, view.cross?.bare)}.`, 2600);
  } else if (round.nPlayed) prompt('Your turn', 1200);
  $('#btn-hint').disabled = false;
  const several = legalMask(view).reduce((a, b) => a + b, 0) > 1;
  let hinted = false;
  const advice = several ? ask(view, 'shark') : null;
  return new Promise((done) => {
    const play = (tile, side) => {
      if (over(m) || !options.get(tile)?.includes(side)) return;
      table.on.play = table.on.refused = m.hint = null;
      // Keyboard players get focus back on their next turn.
      m.keyboard = $('#keys').contains(document.activeElement);
      $('#keys').innerHTML = '';
      $('#btn-hint').disabled = true;
      prompt('');
      advice?.then(({ probs, action }) => {
        if (!probs) return;
        const same = tile === tileOf(action) && (view.nPlayed === 0 || twin(view, side) === twin(view, endOf(action)));
        m.agree[0] += same;
        m.agree[1]++;
      });
      done(moveOf(tile, side));
    };
    table.on.play = play;
    table.on.refused = (t) => prompt(`${face(t)} doesn’t fit ${list([...new Set(view.ends)], 'or')}.`, 1600);
    m.hint = async () => {
      if (!advice) return prompt('That’s your only move.', 1800);
      const { action, probs } = await advice;
      if (m.hint == null) return;
      if (!probs) return prompt('Hints need the trained network, which did not load.', 2600);
      const t = tileOf(action), side = endOf(action), value = view.ends[side];
      const alike = options.get(t).filter((s) => view.ends[s] === value).some((s) => twin(view, s) !== twin(view, side));
      const end = round.nPlayed && options.get(t).length > 1 ? ` on the ${alike ? `${SIDES[side]} ` : ''}${value}` : '';
      if (!hinted) {
        hinted = true; // asking again on the same turn is still one hint
        m.hints++;
        m.allHints++;
      }
      await table.pick(t); // it may ask which end: the hint answers that, so it comes after
      if (m.hint == null) return;
      prompt(`The AI would play ${face(t)}${end} (${Math.round(probs[action] * 100)}% sure).`, 4200);
    };
    $('#keys').innerHTML = '';
    for (const [t, sides] of options) for (const s of sides) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = round.nPlayed ? `Play ${face(t)} on the ${SIDES[s]} end, ${view.ends[s]}` : `Lead ${face(t)}`;
      b.onfocus = () => b.matches(':focus-visible') && table.pick(t);
      b.onclick = () => play(t, s);
      $('#keys').append(b);
    }
    if (m.keyboard) $('#keys button')?.focus({ preventScroll: true });
  });
}

async function show(m, events) {
  for (const e of events) {
    if (m.live) narrate(m, e);
    const rack = e.seat === 0 ? null : e.seat - 1;
    if (e.type === 'play') await table.play(e.tile, e.side, rack);
    else if (e.type === 'score') {
      say(m, e.seat, `+${e.points}`);
      if (m.live) sound('score');
    } else if (e.type === 'draw') {
      say(m, e.seat, e.tiles.length === 1 ? 'Draws one' : `Draws ${e.tiles.length}`);
      await table.draw(e.tiles, rack);
    } else if (e.type === 'pass') {
      say(m, e.seat, 'Knock knock');
      if (m.live) sound('knock');
      await wait(650 / table.speed);
    }
    if (over(m)) return;
    refresh(m);
    showReadIfLive(m);
  }
}

function result(m, finished) {
  const { round } = m, w = round.winner, el = $('#result');
  let mine = w >= 0 && sideOf(m, w) === 0, champion = -1, tally = '';
  const last = round.points[w] ?? 0;
  let title, why;
  if (finished) {
    const top = [...m.scores.keys()].sort((a, b) => total(m, b) - total(m, a))[0];
    const won = sideOf(m, top) === 0;
    [champion, mine] = [sideOf(m, top), won];
    title = won ? (m.teams ? 'You and Otto win the match' : 'You win the match')
      : m.teams ? 'Vera and Nilo win the match' : `${PEOPLE[top]} wins the match`;
    const key = recordKey(m.table, m.variant, m.levels);
    record[key] ??= [0, 0];
    record[key][0] += won;
    record[key][1]++;
    save('boneyard.record', record);
    const [wins, played] = record[key];
    tally = `Matches won at this table: ${wins} of ${played}. `;
    sound(won ? 'win' : 'lose');
  } else if (w < 0) title = 'Blocked, all square';
  else if (round.blocked) title = `Blocked. ${w === 0 ? 'You were' : `${PEOPLE[w]} was`} lightest`;
  else title = `${w === 0 ? 'You' : PEOPLE[w]} went out`;
  if (!finished) sound(mine ? 'win' : 'lose');
  if (w < 0) why = 'Nobody could play and the lightest hands tied, so nobody scores.';
  else if (round.blocked) why = `Nobody could play. The difference in pips is worth ${last}.`;
  else why = `The pips left in ${m.n === 2 || m.teams ? 'the other' : 'every other'} hand${m.teams || m.n > 2 ? 's' : ''} count for ${last}.`;
  if (m.variant === 2 && w >= 0) why = `${PEOPLE[w]} ${w === 0 ? 'take' : 'takes'} ${last} this round, fives included.`;
  $('h2', el).textContent = title;
  $('.why', el).textContent = why;
  const seats = m.teams ? [0, 1] : [...m.scores.keys()];
  $('.scores', el).innerHTML = seats.map((s) => {
    const gain = m.teams ? round.points[s] + round.points[s + 2] : round.points[s];
    const name = m.teams ? ['You and Otto', 'Vera and Nilo'][s] : PEOPLE[s];
    const color = ['--you', '--s1', '--s2', '--s3'][s];
    const used = finished ? m.allHints : m.hints, about = `${used} ${used === 1 ? 'hint' : 'hints'} used this ${finished ? 'match' : 'round'}`;
    const hints = s ? '' : `<span class="hints" role="img" aria-label="${about}" title="${about}">${$('#btn-hint svg').outerHTML}${used}</span>`;
    return `<li style="--c:var(${color})"${s === champion ? ' class="champion"' : ''}><b>${name}</b>${hints}<span class="gain">${gain ? `+${gain}` : ''}</span><span class="sum">${total(m, s)}</span></li>`;
  }).join('');
  $('.agree', el).textContent = tally + (m.agree[1]
    ? `You and the AI agreed on ${m.agree[0]} of your ${m.agree[1]} choices.` : '');
  el.classList.toggle('match-over', finished);
  const go = $('.primary', el), home = $('.home', el);
  go.textContent = finished ? 'Play again' : 'Next round';
  home.hidden = !finished;
  home.onclick = openMenu;
  return new Promise((done) => {
    m.close = () => { el.hidden = true; frameTable(); done(); };
    // Give people a moment to look at the hands that were just turned over.
    setTimeout(() => {
      if (over(m)) return done();
      el.hidden = false;
      frameTable();
      table.arrange(false, { dur: 450, arc: 0 }).then(() => {
        if (finished && mine && !over(m) && !el.hidden) table.cheer();
      });
      go.onclick = m.close;
      go.focus({ preventScroll: true });
    }, 1300 / table.speed);
  });
}

// ------------------------------------------------------------------ screens
/** Tells the table what covers part of it. */
function frameTable() {
  const card = $('#result');
  return table.frame({
    menu: document.body.dataset.screen === 'menu', read: readOpen,
    card: card.hidden ? null : { w: card.offsetWidth, h: card.offsetHeight },
  });
}
function openMenu() {
  match?.close?.();
  $('#log').innerHTML = '';
  $('#menu').scrollTop = 0;
  document.body.dataset.screen = 'menu';
  $('#hud').hidden = true;
  $('#result').hidden = true;
  $('#menu').hidden = false;
  $('#seats').innerHTML = $('#keys').innerHTML = '';
  prompt('');
  frameTable();
  table.speed = 1;
  showRecord();
  runMatch({ live: false, table: 0, variant: 1, target: 100 });
}

function startGame() {
  document.body.dataset.screen = 'game';
  $('#menu').hidden = true;
  $('#hud').hidden = false;
  frameTable();
  table.speed = Number(settings.pace);
  $('#btn-hint').disabled = true;
  const options = { live: true, table: +setup.table, variant: +setup.variant, levels: levels(), target: +setup.target };
  runMatch(options);
}

/** The levels chosen for the seats after yours, as many as the table has. */
const levels = () => ['level1', 'level2', 'level3'].slice(0, SEATS[setup.table] - 1).map((k) => setup[k]);
/** Matches are counted by table, rules and opposition. Equal opponents count under their one level, as they always did. */
const recordKey = (table, variant, all) => `${table}-${variant}-${all.every((l) => l === all[0]) ? all[0] : all.join('+')}`;

function showLevels(changed = '') {
  const all = levels(), teams = +setup.table === TEAMS;
  document.querySelectorAll('.rival').forEach((row, i) => {
    row.hidden = i >= all.length;
    row.style.setProperty('--c', `var(--${teams && i === 1 ? 'you' : teams ? 's1' : `s${i + 1}`})`);
    $('b', row).innerHTML = PEOPLE[i + 1] + (teams && i === 1 ? ' <small>partner</small>' : '');
  });
  $('#menu').style.setProperty('--absent', 3 - all.length);
  $('.rivals legend').textContent = teams ? 'Partner and opponents' : all.length > 1 ? 'Opponents' : 'Opponent';
  // With mixed levels the note explains the one just picked.
  const same = all.every((l) => l === all[0]), i = Math.max(0, ['level1', 'level2', 'level3'].indexOf(changed));
  $('#level-note').textContent = trouble || (same ? '' : `${PEOPLE[i + 1]}: `) + LEVEL_NOTES[same ? all[0] : all[i] ?? all[0]];
}

function showRecord(changed) {
  $('#rule-note').textContent = RULE_NOTES[setup.variant];
  showLevels(changed);
  const [w, n] = record[recordKey(setup.table, setup.variant, levels())] ?? [0, 0];
  $('#record').textContent = n ? `You’ve won ${w} of ${n} ${n === 1 ? 'match' : 'matches'} at this table.` : '';
}

function applySettings() {
  document.body.dataset.time = settings.time;
  $('meta[name=theme-color]').content = settings.time === 'noon' ? '#d7e0d9' : '#131c2b';
  table.setTime(settings.time);
  if (applySettings.tiles !== settings.tiles) table.setTiles((applySettings.tiles = settings.tiles));
  if (match?.live) table.speed = Number(settings.pace);
  table.setGraphics(settings.graphics);
  setSound(settings.sound === 'on');
  setMusic(settings.music);
}

const bind = (form, data, key, after) => {
  for (const el of form.elements) if (el.name in data) el.checked = el.value === String(data[el.name]);
  form.addEventListener('change', (e) => {
    data[e.target.name] = e.target.value;
    save(key, data);
    after(e.target.name);
  });
};
bind($('#setup'), setup, 'boneyard.setup', showRecord);
bind($('#settings form'), settings, 'boneyard.settings', applySettings);
$('#setup').addEventListener('submit', (e) => { e.preventDefault(); startGame(); });
$('#btn-settings').onclick = () => $('#settings').showModal();
$('#btn-leave').onclick = openMenu;
$('#btn-hint').onclick = () => match?.hint?.();
$('#btn-read').onclick = () => {
  readOpen = !readOpen;
  showRead();
  frameTable();
  table.arrange(false, { dur: 380, arc: 0 });
};
addEventListener('resize', () => { frameTable(); table.resize(); });
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || $('#settings').open) return;
  if (e.key === 'm') $(`#settings [name=music][value=${settings.music === 'off' ? 'on' : 'off'}]`).click();
  if (!match?.live) return;
  if (e.key === 'h') match.hint?.();
  if (e.key === 'r') $('#btn-read').click();
  if (e.key === 'Escape') {
    document.activeElement?.blur();
    table.pick(null);
  }
});

applySettings();
openMenu();
try { audio(); } catch { /* no audio device */ }
if (test && test.has('test')) window.boneyard = { get match() { return match; }, table }; // holds every hand
