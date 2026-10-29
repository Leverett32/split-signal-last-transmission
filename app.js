const view = document.querySelector('#view');
const connection = document.querySelector('#connection-label').parentElement;
const label = document.querySelector('#connection-label');
const storeKey = 'split-signal-session';
let current = null;
let source = null;
let receivedAt = Date.now();
let pending = false;
let toastTimer = null;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function session() { try { return JSON.parse(sessionStorage.getItem(storeKey) || 'null'); } catch { return null; } }
function saveSession(value) { sessionStorage.setItem(storeKey, JSON.stringify(value)); }
function setConnection(mode, text) { connection.className = `live-indicator ${mode}`; label.textContent = text; }
function toast(text) {
  document.querySelector('.toast')?.remove();
  const node = document.createElement('div'); node.className = 'toast'; node.textContent = text; document.body.append(node);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.remove(), 2300);
}
async function request(path, data) {
  const response = await fetch(path, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Something went wrong.');
  return result;
}
function goHome(errorText = '') {
  current = null; source?.close(); source = null; setConnection('', 'SIGNAL STANDBY');
  const code = new URLSearchParams(location.search).get('room') || '';
  view.innerHTML = `<section class="hero"><p class="eyebrow">DISTRESS FREQUENCY · 07:43 UTC</p><h1>Somewhere,<br>someone is <em>listening.</em></h1><p class="hero-copy">The research vessel Meridian has crashed on an uncharted moon. Restore its systems, rebuild the signal, and bring rescue within range.</p></section><section class="entry-grid"><form class="entry-card" id="entry-form"><div class="field"><label for="name">Your call sign</label><input class="text-input" id="name" name="name" maxlength="20" autocomplete="nickname" placeholder="e.g. Northstar" required></div><div class="field"><label for="room-code">Room code <span class="subtle">(joining a crew?)</span></label><input class="text-input" id="room-code" name="code" maxlength="5" autocomplete="off" placeholder="5 letters or numbers" value="${esc(code.toUpperCase())}"></div><div class="button-row"><button class="btn" type="submit" data-mode="create">START A CREW ↗</button><button class="btn secondary" type="submit" data-mode="join">JOIN AN OPERATION</button></div><p class="error" id="home-error" role="status">${esc(errorText)}</p></form><aside class="brief-card"><h2>HOW TO GET RESCUED</h2><ol><li><strong>Split into two stations</strong><br>At least two operators: one each in Engineering and Flight. Extra crew join either station.</li><li><strong>Talk before you act</strong><br>Share keys in crew text chat. Enter the other station’s key; both stations must confirm.</li><li><strong>Read the signal together</strong><br>Compare your private route clues, agree on a destination, and both select it.</li><li><strong>Protect the connections</strong><br>Time drains hull signal. Wrong keys cost 8%; wrong routes cost 10%. Two mistakes before a repair drop your latest link. Reach the beacon before 25%.</li></ol></aside></section>`;
  document.querySelector('#entry-form').addEventListener('submit', async event => {
    event.preventDefault(); if (pending) return;
    const mode = event.submitter?.dataset.mode || 'create';
    const name = document.querySelector('#name').value.trim();
    const roomCode = document.querySelector('#room-code').value.trim().toUpperCase();
    const error = document.querySelector('#home-error'); error.textContent = '';
    if (!name) { error.textContent = 'Add a call sign to continue.'; return; }
    if (mode === 'join' && !roomCode) { error.textContent = 'Enter your crew’s five-character room code.'; return; }
    busy(true);
    try {
      const payload = mode === 'create' ? await request('/api/rooms', { name }) : await request(`/api/rooms/${encodeURIComponent(roomCode)}/join`, { name });
      enter(payload.code, payload.playerId);
    } catch (error) { error.textContent = error.message; }
    finally { busy(false); }
  });
}
function busy(value) { pending = value; document.querySelectorAll('button').forEach(button => button.disabled = value); }
async function enter(code, playerId) {
  saveSession({ code, playerId }); history.replaceState({}, '', `/?room=${encodeURIComponent(code)}`);
  try { current = await request(`/api/rooms/${code}?playerId=${encodeURIComponent(playerId)}`); receivedAt = Date.now(); render(); connect(code, playerId); }
  catch (error) { sessionStorage.removeItem(storeKey); goHome(error.message); }
}
function connect(code, playerId) {
  source?.close(); setConnection('waiting', 'RECONNECTING');
  source = new EventSource(`/api/rooms/${code}/events?playerId=${encodeURIComponent(playerId)}`);
  source.addEventListener('state', event => {
    const next = JSON.parse(event.data);
    if (next.error) { source.close(); setConnection('', 'SIGNAL LOST'); toast(next.error); return; }
    current = next; receivedAt = Date.now(); setConnection('connected', 'LIVE SIGNAL'); render();
  });
  source.onerror = () => setConnection('waiting', 'RECONNECTING');
}
function timerValue() { return Math.max(0, (current?.secondsLeft || 0) - Math.floor((Date.now() - receivedAt) / 1000)); }
function timerHtml() {
  const seconds = timerValue();
  return `<div class="timer-stack"><span>TIME TO CRITICAL</span><div class="timer ${seconds <= 90 ? 'urgent' : ''}" id="timer">${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}</div></div>`;
}
function playersHtml() {
  return current.players.map(player => `<span class="player-chip ${player.connected ? '' : 'offline'}"><i></i>${esc(player.name)}<small>${player.role === 'ENGINEERING' ? 'ENGINEERING' : 'FLIGHT'}${player.id === current.hostId ? ' · HOST' : ''}</small></span>`).join('');
}
function systemsHtml() {
  return `<div class="systems"><div class="systems-title">SHIP SYSTEMS</div>${current.systemStatus.map((system, index) => `<div class="system-item ${system.state}"><span class="system-num">0${index + 1}</span><span>${esc(system.system)}</span><b>${system.state === 'restored' ? 'ONLINE' : system.state === 'active' ? 'WORKING' : 'OFFLINE'}</b></div>`).join('')}</div>`;
}
function chatHtml() {
  if (!current.chat?.length) return '<p class="chat-empty">Suit radio is holding. Share what your station can see.</p>';
  return current.chat.map(message => `<div class="chat-line ${message.playerId === current.me.id ? 'mine' : ''}"><div class="chat-meta"><b>${esc(message.name)}</b><time>${new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></div><p>${esc(message.text)}</p></div>`).join('');
}
function integrityHtml() {
  return `<div class="integrity"><span class="integrity-label">HULL SIGNAL ${current.integrity}%</span><div class="meter"><span style="width:${current.integrity}%"></span></div></div>`;
}
function connectionStrainHtml() {
  const active = current.restored.length > 0;
  const strain = active ? current.connectionStrain : 0;
  return `<div class="connection-strain ${strain ? 'strained' : ''}"><div class="strain-head"><span>CONNECTION STRAIN</span><b>${active ? `${strain} / ${current.mistakesPerCascade}` : 'ARMED AFTER FIRST LINK'}</b></div><div class="strain-track"><i style="width:${active ? (strain / current.mistakesPerCascade) * 100 : 0}%"></i></div><small>${active ? 'Two mistakes before the next repair will drop your latest restored system.' : 'Wrong entries still weaken hull signal. No restored link can cascade yet.'}</small></div>`;
}
function lobbyHtml() {
  const host = current.me.id === current.hostId;
  return `<div class="room-head"><div><span class="phase-label">VESSEL MERIDIAN · EMERGENCY BRIEFING</span><h2 class="room-title">The crew is assembling</h2></div><div class="room-code">ROOM <strong>${esc(current.code)}</strong><button class="btn secondary" data-action="copy">COPY</button></div></div><div class="players">${playersHtml()}</div><section class="panel"><div class="panel-kicker">MISSION LOG 01 · IMPACT REPORT</div><h2>We need to get a signal out.</h2><p>The Meridian is down. Main power is gone, the ship network is dark, and rescue cannot see your beacon. Each system needs help from both Engineering and Flight. Your station role determines which key and private trace you can see.</p><div class="howto"><div><b>01 · RESTORE</b><span>Read your station key to the crew. Enter the key shared by the other station. Both stations must confirm each system.</span></div><div><b>02 · NAVIGATE</b><span>After a repair, compare your separate trace clues in crew chat. Agree on a destination, then both select the same place.</span></div><div><b>03 · SURVIVE</b><span>Hull signal drains with time. Wrong keys cost 8%; wrong routes cost 10%. Two mistakes before a repair knock your latest connection offline. Mission lost at 25%.</span></div></div><div class="lobby-note"><b>CREW TEXT RADIO ACTIVE</b><br>Use the built-in chat to share keys and clues while shipboard communications are offline.</div><div class="lobby-code">${esc(current.code)}</div><div class="copy-hint">Share this room code · 2–6 operators · no accounts or installs</div><div class="lobby-note">The route to rescue changes each mission. You’ll need both stations to work out the order.</div>${host ? `<button class="btn full" data-action="start" ${current.players.length < 2 ? 'disabled' : ''}>${current.players.length < 2 ? 'WAITING FOR FLIGHT OPERATOR' : 'BEGIN EMERGENCY PROCEDURE ↗'}</button>` : '<p class="copy-hint">The host will begin when everyone is ready.</p>'}<button class="btn secondary full return-button" data-action="leave-room">RETURN TO MAIN DASHBOARD</button><p class="error" id="game-error" role="status"></p></section>`;
}
function roundHtml() {
  const stage = current.stageData, card = current.stationCard, confirmed = current.stations[current.me.role];
  return `<div class="room-head"><div><span class="phase-label">SYSTEM ${String(current.stageIndex + 1).padStart(2, '0')} / ${String(current.systemStatus.length).padStart(2, '0')} · ${esc(stage.location)}</span><h2 class="room-title">${esc(stage.system)}</h2></div>${timerHtml()}</div><div class="players">${playersHtml()}</div><div class="game-grid"><section class="panel mission-panel">${integrityHtml()}${connectionStrainHtml()}${current.feedback ? `<div class="route-feedback ${current.feedback.includes('Integrity') ? 'warning' : ''}" role="status">${esc(current.feedback)}</div>` : ''}<div class="panel-kicker">${esc(stage.title)}</div><p>${esc(stage.brief)}</p><div class="private-key"><span>YOUR STATION KEY · ${esc(card.role)}</span><strong>${esc(card.ownKey)}</strong><small>Share this key in crew chat. Then enter the ${esc(card.targetRole)} key your crewmate sends you.</small></div><div class="station-status"><div class="station-status-title">BOTH STATIONS MUST CONFIRM</div>${['ENGINEERING', 'FLIGHT'].map(role => `<div class="station-row"><span>${role}</span><b class="${current.stations[role] ? 'ok' : ''}">${current.stations[role] ? 'KEY CONFIRMED' : 'AWAITING KEY'}</b></div>`).join('')}</div>${confirmed ? `<div class="awaiting"><b>YOUR STATION CONFIRMED</b><br>Waiting for ${esc(card.targetRole)} to enter the key you shared.</div>` : `<form id="station-form" class="station-form"><label for="station-key">ENTER THE ${esc(card.targetRole)} KEY</label><div class="key-entry"><input class="text-input" id="station-key" maxlength="12" autocomplete="off" placeholder="e.g. ${card.targetRole === 'FLIGHT' ? 'FLT' : 'ENG'}-482" required><button class="btn" type="submit">CONFIRM ↗</button></div></form>`}<p class="error" id="game-error" role="status"></p></section><aside class="panel system-panel">${systemsHtml()}<div class="stage-direction"><span>MISSION PROGRESS</span><b>${current.stageIndex + 1} / ${current.systemStatus.length}</b></div><div class="progress-track"><i style="width:${(current.stageIndex / current.systemStatus.length) * 100}%"></i></div></aside></div>`;
}
function navigationHtml() {
  return `<div class="room-head"><div><span class="phase-label">NAVIGATION · TRACE ${current.restored.length} / ${current.systemStatus.length}</span><h2 class="room-title">Where should the crew go?</h2></div>${timerHtml()}</div><div class="players">${playersHtml()}</div><div class="game-grid"><section class="panel mission-panel">${integrityHtml()}${connectionStrainHtml()}<div class="panel-kicker">PRIVATE SIGNAL TRACE · ${esc(current.me.role)}</div><p class="next-hint">${esc(current.navigationFragment || 'No trace fragment available. Check the crew channel.')}</p><p class="subtle trace-instruction">Your station sees only this clue. Share it in crew chat and compare it with the other station’s clue. Decide together, then both select the same un-restored destination. A mismatched vote costs no signal.</p>${current.feedback ? `<div class="route-feedback ${current.feedback.startsWith('Wrong') || current.feedback.startsWith('CASCADE') ? 'warning' : ''}" role="status">${esc(current.feedback)}</div>` : ''}<div class="panel-kicker map-heading">SELECT A DESTINATION</div><div class="location-map">${current.locationChoices.map((item, index) => `<button class="location-card ${item.state} ${item.votes?.length ? 'voted' : ''}" data-action="location" data-location="${esc(item.id)}" ${item.state === 'restored' ? 'disabled' : ''}><span class="location-index">0${index + 1}</span><strong>${esc(item.location)}</strong><small>${esc(item.system)} · ${item.state === 'restored' ? 'RESTORED' : 'SIGNAL TRACE NEEDED'}</small><b>${item.state === 'restored' ? 'ONLINE' : item.votes?.length ? `PICKED · ${esc(item.votes.join(' + '))}` : 'SELECT ↗'}</b></button>`).join('')}</div><p class="error" id="game-error" role="status"></p></section><aside class="panel system-panel">${systemsHtml()}<div class="stage-direction"><span>MISSION PROGRESS</span><b>${current.restored.length} / ${current.systemStatus.length}</b></div><div class="progress-track"><i style="width:${(current.restored.length / current.systemStatus.length) * 100}%"></i></div><small class="critical-note">MISSION LOST AT ${current.criticalIntegrity}% INTEGRITY</small></aside></div>`;
}
function finishHtml() {
  const success = current.resultCode === 'success';
  return `<section class="panel finish ${success ? 'success' : 'failed'}"><div class="stamp">${success ? '✦' : '!'}</div><span class="phase-label">MISSION ${success ? 'COMPLETE' : 'ABORTED'}</span><h2>${success ? 'Rescue has your signal.' : 'Signal lost.'}</h2><p>${esc(current.result)}</p><div class="mini-stats"><div><strong>${current.systemStatus.length}</strong>SYSTEMS</div><div><strong>${current.integrity}%</strong>SIGNAL</div><div><strong>${current.players.length}</strong>OPERATORS</div></div><button class="btn" data-action="home">RETURN TO DASHBOARD</button></section>`;
}
function roomView() {
  const main = current.phase === 'lobby' ? lobbyHtml() : current.phase === 'finished' ? finishHtml() : current.phase === 'navigating' ? navigationHtml() : roundHtml();
  return `<section class="room-layout"><div>${main}</div><aside class="chat-panel"><div class="chat-head"><div><span class="chat-title">LOCAL CREW COMMS</span><small>SUIT RADIO · SHIP NETWORK OFFLINE</small></div><span>${current.players.length} CREW</span></div><div class="chat-log" id="chat-log" aria-live="polite">${chatHtml()}</div><form class="chat-form" id="chat-form"><input id="chat-input" maxlength="240" placeholder="Transmit a message…" aria-label="Crew radio message" autocomplete="off"><button class="btn" type="submit" aria-label="Send message">↗</button></form><div class="radio-footer"><i></i>SHORT-RANGE CHANNEL ACTIVE</div></aside></section>`;
}
function render() {
  if (!current) return;
  setConnection('connected', 'LIVE SIGNAL'); view.innerHTML = roomView();
  const log = document.querySelector('#chat-log'); if (log) log.scrollTop = log.scrollHeight;
  document.querySelector('#chat-form')?.addEventListener('submit', async event => {
    event.preventDefault(); const input = document.querySelector('#chat-input'), text = input.value.trim(); if (!text) return; input.value = '';
    try { await act('chat', { text }); } catch (error) { toast(error.message); }
  });
  document.querySelector('#station-form')?.addEventListener('submit', async event => {
    event.preventDefault(); const key = document.querySelector('#station-key').value.trim();
    try { await act('submit', { key }); } catch (error) { const node = document.querySelector('#game-error'); if (node) node.textContent = error.message; }
  });
}
async function act(action, payload = {}) {
  const saved = session(); if (!saved) throw new Error('Room session ended.');
  const result = await request(`/api/rooms/${saved.code}/${action}?playerId=${encodeURIComponent(saved.playerId)}`, payload);
  current = result; receivedAt = Date.now(); render(); return result;
}
async function copyText(value) {
  try { await navigator.clipboard.writeText(value); }
  catch { const input = document.createElement('textarea'); input.value = value; input.style.position = 'fixed'; input.style.opacity = '0'; document.body.append(input); input.select(); document.execCommand('copy'); input.remove(); }
  toast('Copied to clipboard.');
}
view.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]'); if (!button || pending) return;
  try {
    if (button.dataset.action === 'copy') await copyText(`${location.origin}/?room=${current.code}`);
    else if (button.dataset.action === 'home') { source?.close(); source = null; sessionStorage.removeItem(storeKey); history.replaceState({}, '', '/'); goHome(); }
    else if (button.dataset.action === 'leave-room') {
      const saved = session(); if (saved) await request(`/api/rooms/${saved.code}/leave?playerId=${encodeURIComponent(saved.playerId)}`, {});
      source?.close(); source = null; sessionStorage.removeItem(storeKey); history.replaceState({}, '', '/'); goHome();
    } else if (button.dataset.action === 'start') await act('start');
    else if (button.dataset.action === 'location') await act('location', { id: button.dataset.location });
  } catch (error) { const node = document.querySelector('#game-error'); if (node) node.textContent = error.message; else toast(error.message); }
});
setInterval(() => {
  if (!['playing', 'navigating'].includes(current?.phase)) return;
  const seconds = timerValue(), timer = document.querySelector('#timer');
  if (timer) { timer.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; timer.classList.toggle('urgent', seconds <= 90); }
  const integrity = Math.max(current.criticalIntegrity, current.integrity - (Date.now() - receivedAt) / 1000 / 8);
  document.querySelectorAll('.meter span').forEach(meter => meter.style.width = `${integrity}%`);
  document.querySelectorAll('.integrity-label').forEach(node => node.textContent = `HULL SIGNAL ${Math.floor(integrity)}%`);
}, 500);

const saved = session();
if (saved?.code && saved?.playerId) enter(saved.code, saved.playerId); else goHome();
