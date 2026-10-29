const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const rooms = new Map();
const ROLE_ENGINEERING = 'ENGINEERING';
const ROLE_FLIGHT = 'FLIGHT';
const ROLES = [ROLE_ENGINEERING, ROLE_FLIGHT];
const CRITICAL_INTEGRITY = 25;
const DECAY_INTERVAL_MS = 8_000;
const WRONG_LOCATION_COST = 10;
const WRONG_KEY_COST = 8;
const MISTAKES_PER_CASCADE = 2;
const LOCATIONS = [
  { id: 'engineering', system: 'AUXILIARY POWER', location: 'Engineering Bay', title: 'Wake the emergency bus', brief: 'The crash killed the main grid. Emergency batteries still hold, but the crossfeed is locked at both ends. Exchange station keys over your suit radios, then enter the key from the other station.' },
  { id: 'comms', system: 'INTERNAL COMMS', location: 'Comms Array', title: 'Restore the shipboard network', brief: 'The suit radios work; the ship’s internal network does not. Exchange routing keys from Engineering and Flight to bring the array online.' },
  { id: 'flight', system: 'DATA LINK', location: 'Flight Deck', title: 'Align the rescue link', brief: 'The antenna survived, but the navigation packet is out of sync. Exchange your data-link keys and confirm the carrier from both stations.' },
  { id: 'life', system: 'LIFE SUPPORT', location: 'Environmental Control', title: 'Stabilize the crew compartment', brief: 'The impact cracked the atmosphere scrubber loop. Exchange the maintenance keys from both stations to restore safe pressure and clear the next signal trace.' },
  { id: 'beacon', system: 'RESCUE BEACON', location: 'Signal Room', title: 'Send the last transmission', brief: 'Power is stable. The ship network is back. The rescue carrier is in range. Exchange the final authentication keys, then transmit the MAYDAY.' }
];
const LOCATION_BY_ID = Object.fromEntries(LOCATIONS.map(item => [item.id, item]));
const NAVIGATION_FRAGMENTS = {
  comms: {
    [ROLE_ENGINEERING]: 'The trace has no course numbers or pressure readings. Its repeating echo is traveling through the ship’s metal frame.',
    [ROLE_FLIGHT]: 'The signal signature is designed to route conversations between decks, but the shipboard array is dark.'
  },
  flight: {
    [ROLE_ENGINEERING]: 'The trace carries course data rather than crew vitals or voice packets. It needs a stable navigation reference.',
    [ROLE_FLIGHT]: 'Your nav buffer recognizes the star-chart carrier. The flight console can realign its bearing.'
  },
  life: {
    [ROLE_ENGINEERING]: 'Cabin pressure is slipping through a damaged scrubber loop. The environmental valves need attention.',
    [ROLE_FLIGHT]: 'The signal is tied to atmosphere controls and crew vitals, not navigation or shipboard comms.'
  },
  beacon: {
    [ROLE_ENGINEERING]: 'The three repaired systems now align. A strong rescue carrier is isolated in a dedicated signal chamber.',
    [ROLE_FLIGHT]: 'MAYDAY strength peaks at the aft transmitter, beyond the ship’s internal network and navigation array.'
  }
};
function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function makeId() { return crypto.randomUUID(); }
function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 5 }, () => chars[crypto.randomInt(chars.length)]).join(''); } while (rooms.has(code));
  return code;
}
function makeStationKeys() {
  return {
    [ROLE_ENGINEERING]: `ENG-${crypto.randomInt(100, 1000)}`,
    [ROLE_FLIGHT]: `FLT-${crypto.randomInt(100, 1000)}`
  };
}
function currentLocation(room) { return LOCATION_BY_ID[room.currentLocation] || null; }
function applyDecay(room, now = Date.now()) {
  if (!['playing', 'navigating'].includes(room.phase)) return false;
  const steps = Math.floor((now - room.lastDecayAt) / DECAY_INTERVAL_MS);
  if (steps <= 0) return false;
  room.integrity = Math.max(CRITICAL_INTEGRITY, room.integrity - steps);
  room.lastDecayAt += steps * DECAY_INTERVAL_MS;
  if (room.integrity <= CRITICAL_INTEGRITY) finish(room, 'failed');
  return true;
}
function remainingSeconds(room, now = Date.now()) {
  if (!['playing', 'navigating'].includes(room.phase)) return 0;
  return Math.max(0, (room.integrity - CRITICAL_INTEGRITY) * DECAY_INTERVAL_MS / 1000 - (now - room.lastDecayAt) / 1000);
}
function snapshot(room, playerId) {
  const player = room.players.find(item => item.id === playerId);
  if (!player) return { error: 'This operator is no longer in the room.' };
  const location = currentLocation(room);
  const active = ['playing', 'navigating'].includes(room.phase);
  return {
    code: room.code,
    hostId: room.hostId,
    players: room.players.map(({ id, name, role, connected }) => ({ id, name, role, connected })),
    me: { id: player.id, name: player.name, role: player.role },
    phase: room.phase,
    stageIndex: room.restored.length,
    round: room.restored.length,
    stageData: room.phase === 'playing' && location ? { ...location, secondsLeft: Math.ceil(remainingSeconds(room)) } : null,
    currentLocation: room.currentLocation,
    stationCard: room.phase === 'playing' ? { role: player.role, ownKey: room.stationKeys[room.currentLocation][player.role], targetRole: player.role === ROLE_ENGINEERING ? ROLE_FLIGHT : ROLE_ENGINEERING } : null,
    stations: {
      [ROLE_ENGINEERING]: Boolean(room.confirmations[ROLE_ENGINEERING]),
      [ROLE_FLIGHT]: Boolean(room.confirmations[ROLE_FLIGHT])
    },
    restored: room.restored.slice(),
    locationChoices: LOCATIONS.map(item => ({ id: item.id, location: item.location, system: item.system, state: room.restored.includes(item.id) ? 'restored' : item.id === room.currentLocation && room.phase === 'playing' ? 'active' : 'offline', votes: room.navigationVotes ? ROLES.filter(role => room.navigationVotes[role] === item.id) : [] })),
    navigationVotes: room.navigationVotes || { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null },
    navigationFragment: room.phase === 'navigating' ? NAVIGATION_FRAGMENTS[room.route[room.restored.length]][player.role] : null,
    connectionStrain: room.connectionStrain || 0,
    mistakesPerCascade: MISTAKES_PER_CASCADE,
    feedback: room.feedback,
    integrity: room.integrity,
    criticalIntegrity: CRITICAL_INTEGRITY,
    secondsLeft: Math.ceil(remainingSeconds(room)),
    systemStatus: LOCATIONS.map(item => ({ system: item.system, state: room.restored.includes(item.id) ? 'restored' : item.id === room.currentLocation && room.phase === 'playing' ? 'active' : 'offline' })),
    chat: room.chat.slice(-80),
    resultCode: room.result,
    result: room.result === 'success' ? 'Rescue control acknowledged the MAYDAY. The crew is inbound.' : room.result === 'failed' ? 'Hull signal fell to critical before the crew could establish a rescue link.' : null
  };
}
function emit(room) {
  for (const [res, playerId] of room.listeners) {
    if (res.destroyed || res.writableEnded) continue;
    res.write(`event: state\ndata: ${JSON.stringify(snapshot(room, playerId))}\n\n`);
  }
}
function startMission(room) {
  room.phase = 'playing';
  room.currentLocation = 'engineering';
  room.restored = [];
  room.integrity = 100;
  room.lastDecayAt = Date.now();
  room.confirmations = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
  room.navigationVotes = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
  room.connectionStrain = 0;
  room.feedback = null;
}
function recordMistake(room, points, note) {
  room.integrity = Math.max(CRITICAL_INTEGRITY, room.integrity - points);
  const penalty = `${note} Integrity −${points}%.`;
  if (room.integrity <= CRITICAL_INTEGRITY) {
    room.feedback = penalty;
    finish(room, 'failed');
    return;
  }
  if (!room.restored.length) {
    room.feedback = `${penalty} No restored connections can cascade yet.`;
    return;
  }
  room.connectionStrain = (room.connectionStrain || 0) + 1;
  if (room.connectionStrain >= MISTAKES_PER_CASCADE) {
    const droppedId = room.restored.pop();
    const dropped = LOCATION_BY_ID[droppedId];
    room.currentLocation = droppedId;
    room.phase = 'playing';
    room.confirmations = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
    room.navigationVotes = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
    room.connectionStrain = 0;
    room.feedback = `${penalty} CASCADE: ${dropped.system} went offline. Return to ${dropped.location} and reconnect it before continuing.`;
    return;
  }
  room.feedback = `${penalty} CONNECTION STRAIN 1/${MISTAKES_PER_CASCADE}: one more mistake will drop the latest restored system.`;
}
function chooseNextLocation(room, player, id) {
  const role = player.role;
  room.navigationVotes[role] = id;
  const [engineeringVote, flightVote] = ROLES.map(item => room.navigationVotes[item]);
  if (!engineeringVote || !flightVote) {
    room.feedback = `${role === ROLE_ENGINEERING ? 'Engineering' : 'Flight'} selected a destination. The other station must confirm the same location.`;
    return;
  }
  if (engineeringVote !== flightVote) {
    room.feedback = 'The station choices differ. Share both private trace fragments and agree on one destination.';
    return;
  }
  const expected = room.route[room.restored.length];
  if (engineeringVote !== expected) {
    room.navigationVotes = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
    recordMistake(room, WRONG_LOCATION_COST, 'Wrong destination. That system cannot carry the signal yet.');
    return;
  }
  id = engineeringVote;
  room.currentLocation = id;
  room.phase = 'playing';
  room.navigationVotes = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
  room.confirmations = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
  room.feedback = `Trace acquired: ${LOCATION_BY_ID[id].location}. Both stations must reconnect here.`;
}
function finish(room, result) {
  room.phase = 'finished';
  room.result = result;
}
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function roomError(res, message, status = 400) { json(res, status, { error: message }); }
async function body(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 16_000) throw new Error('Request too large'); }
  return raw ? JSON.parse(raw) : {};
}
function normalizeKey(value) { return String(value || '').trim().toUpperCase().replace(/\s+/g, ' '); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  try {
    if (pathname === '/api/health') return json(res, 200, { ok: true });
    if (req.method === 'POST' && pathname === '/api/rooms') {
      const data = await body(req);
      const name = String(data.name || '').trim().slice(0, 20);
      if (!name) return roomError(res, 'Choose a call sign first.');
      const code = makeCode(), id = makeId();
      const midRoute = shuffle(['comms', 'flight', 'life']);
      const room = {
        code, hostId: id,
        players: [{ id, name, role: ROLE_ENGINEERING, connected: true }],
        phase: 'lobby', currentLocation: null, route: ['engineering', ...midRoute, 'beacon'], restored: [], navigationVotes: { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null },
        integrity: 100, lastDecayAt: 0,
        stationKeys: Object.fromEntries(LOCATIONS.map(item => [item.id, makeStationKeys()])),
        confirmations: { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null },
        feedback: null, connectionStrain: 0, chat: [], listeners: new Map(), result: null, updated: Date.now()
      };
      rooms.set(code, room);
      return json(res, 201, { code, playerId: id });
    }
    const join = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/join$/);
    if (req.method === 'POST' && join) {
      const room = rooms.get(join[1]);
      if (!room) return roomError(res, 'Room not found. Check the code and try again.', 404);
      const data = await body(req), name = String(data.name || '').trim().slice(0, 20);
      if (!name) return roomError(res, 'Choose a call sign first.');
      if (room.phase !== 'lobby') return roomError(res, 'This game has already started.', 409);
      if (room.players.length >= 6) return roomError(res, 'This room is full (6 players).', 409);
      const id = makeId(), role = room.players.length % 2 === 0 ? ROLE_ENGINEERING : ROLE_FLIGHT;
      room.players.push({ id, name, role, connected: true }); room.updated = Date.now(); emit(room);
      return json(res, 201, { code: room.code, playerId: id });
    }
    const route = pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})(?:\/(start|submit|location|chat|events|leave))?$/);
    if (route) {
      const room = rooms.get(route[1]);
      if (!room) return roomError(res, 'Room not found.');
      const action = route[2], playerId = url.searchParams.get('playerId');
      const player = room.players.find(item => item.id === playerId);
      if (!player) return roomError(res, 'Reconnect with your room code and call sign.');
      if (req.method === 'GET' && !action) { applyDecay(room); return json(res, 200, snapshot(room, playerId)); }
      if (req.method === 'GET' && action === 'events') {
        applyDecay(room);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`event: state\ndata: ${JSON.stringify(snapshot(room, playerId))}\n\n`);
        room.listeners.set(res, playerId); player.connected = true; room.updated = Date.now(); emit(room);
        const beat = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n'); }, 18_000);
        req.on('close', () => { clearInterval(beat); room.listeners.delete(res); player.connected = false; emit(room); });
        return;
      }
      if (req.method !== 'POST') return roomError(res, 'Unsupported request.', 405);
      const data = await body(req); room.updated = Date.now(); applyDecay(room);
      if (room.phase === 'finished') { emit(room); return json(res, 200, snapshot(room, playerId)); }
      if (action === 'leave') {
        if (room.phase !== 'lobby') return roomError(res, 'You can only leave before the mission begins.', 409);
        for (const [stream, listenerId] of room.listeners) if (listenerId === playerId) { room.listeners.delete(stream); stream.end(); }
        room.players = room.players.filter(item => item.id !== playerId);
        if (room.players.length === 0) { rooms.delete(room.code); return json(res, 200, { left: true }); }
        if (room.hostId === playerId) room.hostId = room.players[0].id;
        emit(room);
        return json(res, 200, { left: true });
      }
      if (action === 'start') {
        if (playerId !== room.hostId) return roomError(res, 'Only the host can begin the mission.', 403);
        if (room.phase !== 'lobby') return roomError(res, 'The mission has already begun.');
        if (room.players.length < 2 || !room.players.some(item => item.role === ROLE_FLIGHT)) return roomError(res, 'Invite one more operator so Engineering and Flight can work together.');
        startMission(room);
      } else if (action === 'location') {
        if (room.phase !== 'navigating') return roomError(res, 'Choose a location only when the crew is navigating.');
        if (!LOCATION_BY_ID[data.id] || room.restored.includes(data.id)) return roomError(res, 'That location is unavailable. Choose an unvisited station.');
        chooseNextLocation(room, player, data.id);
      } else if (action === 'submit') {
        if (room.phase !== 'playing') return roomError(res, 'The crew is not at a station awaiting a key.');
        const role = player.role;
        if (room.confirmations[role]) return roomError(res, `${role === ROLE_ENGINEERING ? 'Engineering' : 'Flight'} has already confirmed this system.`);
        const otherRole = role === ROLE_ENGINEERING ? ROLE_FLIGHT : ROLE_ENGINEERING;
        const expectedKey = room.stationKeys[room.currentLocation][otherRole];
        if (normalizeKey(data.key) !== expectedKey) recordMistake(room, WRONG_KEY_COST, 'That key did not match the other station. Check it over suit radio.');
        else {
          room.confirmations[role] = playerId;
          if (ROLES.every(item => room.confirmations[item])) {
            room.restored.push(room.currentLocation);
            room.connectionStrain = 0;
            if (room.currentLocation === 'beacon') finish(room, 'success');
            else {
              room.currentLocation = null;
              room.phase = 'navigating';
              room.feedback = `System restored: ${LOCATION_BY_ID[room.restored.at(-1)].system}. Two private trace fragments recovered. Share them over suit radio to identify the next station.`;
              room.confirmations = { [ROLE_ENGINEERING]: null, [ROLE_FLIGHT]: null };
            }
          }
        }
      } else if (action === 'chat') {
        const text = String(data.text || '').trim().slice(0, 240);
        if (!text) return roomError(res, 'Write a message first.');
        if (room.chat.filter(message => message.playerId === playerId && Date.now() - message.at < 10_000).length >= 8) return roomError(res, 'Take a moment before sending another message.');
        room.chat.push({ id: makeId(), playerId, name: player.name, text, at: Date.now() });
        if (room.chat.length > 100) room.chat.splice(0, room.chat.length - 100);
      } else return roomError(res, 'Unknown action.', 404);
      emit(room);
      return json(res, 200, snapshot(room, playerId));
    }
    const staticPath = pathname === '/' ? '/index.html' : pathname;
    const resolved = path.resolve(ROOT, `.${staticPath}`);
    if (!resolved.startsWith(ROOT + path.sep) && resolved !== ROOT) return roomError(res, 'Not found.', 404);
    fs.readFile(resolved, (error, file) => {
      if (error) return roomError(res, 'Not found.', 404);
      const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(resolved)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); res.end(file);
    });
  } catch (error) { roomError(res, error.message === 'Request too large' ? error.message : 'The request could not be read.'); }
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const decayed = applyDecay(room, now);
    if (decayed) emit(room);
    if (room.listeners.size === 0 && now - room.updated > 3_600_000) rooms.delete(room.code);
  }
}, 1000).unref();

server.listen(PORT, '0.0.0.0', () => console.log(`Split Signal is listening on port ${PORT}`));
