'use strict';

const $ = id => document.getElementById(id);
let currentState = null;
let lastUpdatedAt = 0;

const GAME_NAMES = { '2xko': '2XKO', ggst: 'GUILTY GEAR STRIVE', mk11: 'MORTAL KOMBAT 11' };
const THEME_CLASSES = ['theme-2xko', 'theme-mk11', 'theme-ggst'];
const FIGHTER_ASSET_BASE = 'https://raw.githubusercontent.com/Lycan-ve/Hot-Coffee-Frontend/master/public/fighters/';

// Iconos locales de Guilty Gear Strive dentro del propio repo (public/Assest).
const GGST_ASSET_PATH = '/Assest/' + encodeURIComponent('Guilty Gear Strive') + '/';
// Nombres del roster cuyo archivo de icono usa una clave distinta.
const GGST_ICON_KEYS = { 'A.B.A': 'ABA', 'Bedman?': 'Bed', 'Happy Chaos': 'HappyChaos', 'Robo-Ky': 'Robo' };

// Iconos locales de MK11 (public/Assest/MK 11). Los archivos usan IDs numéricos
// del atlas del juego; names.json mapea nombre de personaje a ese ID. Si un
// personaje no está en el mapa, su chip muestra solo el nombre.
const MK11_ASSET_PATH = '/Assest/' + encodeURIComponent('MK 11') + '/';
let mk11PortraitMap = {};
fetch(MK11_ASSET_PATH + 'names.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : {})
  .then(map => {
    mk11PortraitMap = map && typeof map === 'object' ? map : {};
    if (currentState) render(currentState);
  })
  .catch(() => { mk11PortraitMap = {}; });

// Rosters por juego para el selector de mains.
const CHAMPIONS_2XKO = [
  'Ahri', 'Akali', 'Blitzcrank', 'Braum', 'Caitlyn', 'Darius', 'Ekko', 'Illaoi',
  'Jinx', 'Lux', 'Samira', 'Senna', 'Sett', 'Teemo', 'Thresh', 'Vi', 'Warwick', 'Yasuo'
];
const CHAMPIONS_GGST = [
  'Sol', 'Ky', 'May', 'Axl', 'Chipp', 'Potemkin', 'Faust', 'Millia', 'Zato',
  'Ramlethal', 'Leo', 'Nagoriyuki', 'Giovanna', 'Anji', 'I-No', 'Goldlewis',
  'Jack-O', 'Happy Chaos', 'Baiken', 'Testament', 'Bridget', 'Sin', 'Bedman?',
  'Asuka', 'Johnny', 'Elphelt', 'A.B.A', 'Slayer', 'Venom', 'Dizzy', 'Unika', 'Lucy', 'Jam', 'Robo-Ky'
];
const CHAMPIONS_MK11 = [
  'Scorpion', 'Liu Kang', 'Kung Lao', 'Sub-Zero', 'Raiden', 'Sonya', 'Johnny Cage',
  'Cassie Cage', 'Jax', 'Jacqui Briggs', 'Baraka', 'Jade', 'Kitana', 'Mileena',
  'Skarlet', "D'Vorah", 'Kotal Kahn', 'Geras', 'Kollector', 'Noob Saibot', 'Cetrion',
  'Shao Kahn', 'Frost', 'Erron Black', 'Shang Tsung', 'Nightwolf', 'Sindel',
  'Terminator', 'Joker', 'Spawn', 'Fujin', 'Sheeva', 'RoboCop', 'Rain', 'Rambo', 'Kabal', 'Kano'
];

// Configuración de detección por juego, medida sobre las capturas de HUD del canal.
// Son proporciones del ancho/alto de la ventana compartida; ajusta con las vistas
// de diagnóstico si un recorte queda desplazado.
// mode 'roster': busca nombres de personajes. mode 'tags': lee etiquetas de jugador
// (el HUD de MK11 no muestra personajes, solo gamertags).
const GAME_DETECT = {
  '2xko': {
    mode: 'roster',
    roster: CHAMPIONS_2XKO,
    teamSize: 2,
    hud: { left: { x: 0.105, y: 0.058, w: 0.335, h: 0.084 }, right: { x: 0.65, y: 0.058, w: 0.335, h: 0.084 } },
    result: { x: 0.14, y: 0.28, w: 0.72, h: 0.40 },
    winWords: ['victory', 'victoria', 'youwin', 'wins', 'winner'],
    lossWords: ['defeat', 'derrota', 'youlose', 'loser']
  },
  'ggst': {
    mode: 'roster',
    roster: CHAMPIONS_GGST,
    teamSize: 1,
    hud: { left: { x: 0.07, y: 0.08, w: 0.17, h: 0.055 }, right: { x: 0.78, y: 0.08, w: 0.17, h: 0.055 } },
    result: { x: 0.25, y: 0.30, w: 0.50, h: 0.40 },
    winWords: ['youwin', 'win', 'wins'],
    lossWords: ['youlose', 'lose', 'defeat']
  },
  'mk11': {
    mode: 'tags',
    roster: CHAMPIONS_MK11,
    teamSize: 1,
    hud: { left: { x: 0.055, y: 0.06, w: 0.20, h: 0.075 }, right: { x: 0.72, y: 0.06, w: 0.20, h: 0.075 } },
    result: { x: 0.22, y: 0.30, w: 0.56, h: 0.38 },
    winWords: ['victory', 'youwin', 'wins', 'winner'],
    lossWords: ['defeat', 'youlose', 'loser']
  }
};

function rosterFor(game) {
  const config = GAME_DETECT[game];
  return config ? config.roster : CHAMPIONS_2XKO;
}

function winRate(profile) {
  const total = profile.wins + profile.losses;
  return total ? Math.round(profile.wins / total * 100) : 0;
}

function streakText(value) {
  if (!value) return '—';
  return value > 0 ? 'W' + value : 'L' + Math.abs(value);
}

function setValueUnlessFocused(id, value) {
  if (document.activeElement !== $(id)) $(id).value = value;
}

function fighterAssetUrl(name, game) {
  // 2XKO: retratos del repo Hot-Coffee-Frontend. GGST: iconos locales de
  // public/Assest. En MK11 el HUD no muestra personajes, solo nombres.
  if (game === 'ggst') {
    if (!CHAMPIONS_GGST.includes(name)) return '';
    return GGST_ASSET_PATH + 'icon_' + encodeURIComponent(GGST_ICON_KEYS[name] || name) + '_0.png';
  }
  if (game === 'mk11') {
    const iconId = mk11PortraitMap[name];
    return iconId ? MK11_ASSET_PATH + '175816_' + encodeURIComponent(iconId) + '_0.png' : '';
  }
  if (!CHAMPIONS_2XKO.includes(name)) return '';
  return FIGHTER_ASSET_BASE + encodeURIComponent(name) + '.png';
}

function createFighterChip(name, className, game) {
  const chip = document.createElement('span');
  chip.className = className;
  const url = fighterAssetUrl(name, game);
  if (url) {
    const image = document.createElement('img');
    image.className = 'fighter-chip-image';
    image.src = url;
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.onerror = () => { image.remove(); chip.classList.add('portrait-fallback'); };
    chip.append(image);
  }
  const label = document.createElement('span');
  label.textContent = name;
  chip.append(label);
  return chip;
}

function makeChips(container, names, className, emptyLabel, game) {
  container.replaceChildren();
  const values = names && names.length ? names : [];
  if (!values.length) {
    const empty = document.createElement('span');
    empty.className = 'detected-empty';
    empty.textContent = emptyLabel;
    container.append(empty);
    return;
  }
  for (const name of values) container.append(createFighterChip(name, className, game));
}

function currentMainsFromInput() {
  const roster = rosterFor(currentState ? currentState.selectedGame : $('game-select').value);
  return $('mains-input').value.split(',').map(name => name.trim()).filter(name => roster.includes(name)).slice(0, 3);
}

function renderMainPicker(selectedNames) {
  const picker = $('main-picker');
  if (!picker) return;
  picker.replaceChildren();
  const game = currentState ? currentState.selectedGame : $('game-select').value;
  const roster = rosterFor(game);
  const selected = selectedNames || [];
  for (const name of roster) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fighter-option';
    button.dataset.name = name;
    button.setAttribute('aria-pressed', String(selected.includes(name)));
    button.title = name;
    const url = fighterAssetUrl(name, game);
    if (url) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.onerror = () => { image.remove(); button.classList.add('portrait-fallback'); };
      button.append(image);
    }
    const label = document.createElement('span');
    label.textContent = name;
    button.append(label);
    picker.append(button);
  }
  const title = $('picker-title');
  if (title) title.textContent = 'ELIGE TUS MAINS · ' + (GAME_NAMES[game] || '');
}

function syncMainPicker(names) {
  const selected = new Set(names || currentMainsFromInput());
  document.querySelectorAll('.fighter-option').forEach(button => {
    const active = selected.has(button.dataset.name);
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function toggleMainPickerCharacter(name) {
  const selected = currentMainsFromInput();
  const index = selected.indexOf(name);
  if (index >= 0) selected.splice(index, 1);
  else if (selected.length < 3) selected.push(name);
  else {
    $('picker-hint').textContent = 'El límite es de tres mains. Quita uno para elegir otro.';
    return;
  }
  $('mains-input').value = selected.join(', ');
  $('picker-hint').textContent = selected.length ? selected.length + '/3 personajes seleccionados.' : 'Selecciona hasta tres personajes. También puedes escribir sus nombres arriba.';
  syncMainPicker(selected);
}

function renderHistory(profile) {
  const list = $('history-list');
  if (!list) return;
  const entries = Array.isArray(profile.matchHistory) ? profile.matchHistory.slice().reverse().slice(0, 20) : [];
  list.replaceChildren();
  if (!entries.length) {
    const note = document.createElement('p');
    note.className = 'empty-note';
    note.textContent = 'Todavía no hay partidas en el historial. Cada victoria o derrota, manual o automática, aparecerá aquí.';
    list.append(note);
    return;
  }
  for (const entry of entries) {
    const item = document.createElement('div');
    item.className = 'history-item';
    const badge = document.createElement('span');
    badge.className = 'result-badge ' + entry.result;
    badge.textContent = entry.result === 'win' ? 'VICTORIA' : 'DERROTA';
    const copy = document.createElement('div');
    copy.className = 'history-copy';
    const line = document.createElement('span');
    line.className = 'history-line';
    const team = entry.team && entry.team.length ? entry.team.join(' + ') : 'Personaje no detectado';
    const opp = entry.opponents && entry.opponents.length ? ' vs ' + entry.opponents.join(' + ') : '';
    line.textContent = team + opp;
    const meta = document.createElement('span');
    meta.className = 'history-meta';
    meta.textContent = entry.at ? new Date(entry.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '';
    copy.append(line, meta);
    const source = document.createElement('span');
    source.className = 'history-source';
    source.textContent = entry.source === 'auto' ? 'AUTO' : 'MANUAL';
    item.append(badge, copy, source);
    list.append(item);
  }
}

function renderCharStats(profile) {
  const wrap = $('char-stats-list');
  if (!wrap) return;
  const raw = profile.charStats && typeof profile.charStats === 'object' ? profile.charStats : {};
  const rows = Object.keys(raw)
    .map(name => ({ name, wins: raw[name].wins || 0, losses: raw[name].losses || 0 }))
    .filter(row => row.wins + row.losses > 0)
    .sort((a, b) => (b.wins + b.losses) - (a.wins + a.losses))
    .slice(0, 8);
  wrap.replaceChildren();
  if (!rows.length) {
    const note = document.createElement('p');
    note.className = 'empty-note';
    note.textContent = 'El win rate por personaje aparece aquí cuando la detección registra tus partidas.';
    wrap.append(note);
    return;
  }
  for (const row of rows) {
    const total = row.wins + row.losses;
    const pct = Math.round(row.wins / total * 100);
    const card = document.createElement('div');
    card.className = 'char-stat';
    const name = document.createElement('div');
    name.className = 'char-stat-name';
    name.textContent = row.name;
    const line = document.createElement('div');
    line.className = 'char-stat-line';
    line.textContent = row.wins + 'W · ' + row.losses + 'L · ' + pct + '% WR';
    const bar = document.createElement('div');
    bar.className = 'char-stat-bar';
    const fill = document.createElement('span');
    fill.style.width = pct + '%';
    bar.append(fill);
    card.append(name, line, bar);
    wrap.append(card);
  }
}

function renderToday(profile) {
  const note = $('today-note');
  if (!note) return;
  const history = Array.isArray(profile.matchHistory) ? profile.matchHistory : [];
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  let wins = 0;
  let losses = 0;
  for (const entry of history) {
    if (entry.at && entry.at >= startOfDay.getTime()) {
      if (entry.result === 'win') wins += 1;
      else losses += 1;
    }
  }
  if (!wins && !losses) {
    note.textContent = 'HOY: sin partidas registradas todavía.';
    return;
  }
  const total = wins + losses;
  const pct = Math.round(wins / total * 100);
  note.textContent = 'HOY: ' + wins + 'W · ' + losses + 'L · ' + pct + '% win rate.';
}

function render(state) {
  currentState = state;
  const profile = state.profiles[state.selectedGame];
  setValueUnlessFocused('player-name-input', state.playerName);
  setValueUnlessFocused('game-select', state.selectedGame);
  setValueUnlessFocused('mains-input', profile.mains.join(', '));
  renderMainPicker(currentMainsFromInput());
  $('picker-hint').textContent = profile.mains.length ? profile.mains.length + '/3 personajes seleccionados.' : 'Selecciona hasta tres personajes. También puedes escribir sus nombres arriba.';
  $('position-select').value = state.position;
  $('scale-range').value = Math.round(state.scale * 100);
  $('opacity-range').value = state.opacity;
  $('scale-output').value = Math.round(state.scale * 100) + '%';
  $('opacity-output').value = state.opacity + '%';
  $('session-reset-mode').value = state.sessionResetMode || 'manual';
  $('session-idle-minutes').value = state.sessionIdleMinutes || 30;
  $('session-idle-wrap').hidden = (state.sessionResetMode || 'manual') !== 'idle';
  const ggstApi = state.ggstApi || {};
  setValueUnlessFocused('ggst-token-input', ggstApi.token || '');
  setValueUnlessFocused('ggst-player-id-input', ggstApi.playerId || '');
  $('ggst-api-toggle').checked = ggstApi.enabled === true;
  $('ggst-api-status').textContent = ggstApi.lastStatus || '';
  $('summary-wins').textContent = profile.wins;
  $('summary-losses').textContent = profile.losses;
  $('summary-rate').textContent = winRate(profile) + '%';
  $('summary-streak').textContent = streakText(profile.streak);
  renderToday(profile);
  renderHistory(profile);
  renderCharStats(profile);

  $('preview-game').textContent = GAME_NAMES[state.selectedGame] + ' · RÉCORD DE SESIÓN';
  $('preview-player').textContent = state.playerName;
  $('preview-wins').textContent = profile.wins;
  $('preview-losses').textContent = profile.losses;
  $('preview-rate').innerHTML = winRate(profile) + '<span class="percent">%</span>';
  makeChips($('preview-mains'), profile.mains, 'main-chip', 'Sin configurar', state.selectedGame);


  const streak = $('preview-streak');
  if (profile.streak) {
    streak.hidden = false;
    streak.textContent = profile.streak > 0 ? '↗ ' + profile.streak + ' W' : '↘ ' + Math.abs(profile.streak) + ' L';
  } else streak.hidden = true;

  const mount = $('preview-mount');
  mount.style.opacity = String(state.opacity / 100);
  const card = mount.querySelector('.preview-card');
  card.classList.remove.apply(card.classList, THEME_CLASSES);
  card.classList.add('theme-' + state.selectedGame);
  card.style.transform = 'scale(' + (0.27 * state.scale) + ')';
  card.classList.toggle('position-bottom-center', state.position === 'bottom-center');
  card.style.transformOrigin = state.position === 'bottom-center' ? 'bottom center' : (state.position.endsWith('left') ? 'top left' : 'top right');
  card.style.top = state.position.startsWith('top') ? '14.5%' : 'auto';
  card.style.bottom = state.position.startsWith('bottom') ? '3%' : 'auto';
  card.style.left = state.position === 'bottom-center' ? '50%' : (state.position.endsWith('left') ? '2%' : 'auto');
  if (state.position === 'bottom-center') card.style.marginLeft = '-440px'; else card.style.marginLeft = '0';
  card.style.right = state.position.endsWith('right') ? '2%' : 'auto';

}

async function api(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar el cambio.');
  return data.state;
}

async function refresh() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('Error de conexión');
    const state = await response.json();
    if (!currentState || state.updatedAt !== lastUpdatedAt) {
      lastUpdatedAt = state.updatedAt;
      render(state);
    }
  } catch (error) {
    $('save-message').textContent = 'No hay conexión con el servidor local.';
  }
}

async function saveProfile() {
  if (!currentState) return;
  const next = structuredClone(currentState);
  next.playerName = $('player-name-input').value.trim() || 'PLAYER';
  const newGame = $('game-select').value;
  next.selectedGame = newGame;
  next.profiles[newGame].mains = $('mains-input').value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 3);
  try {
    const saved = await api('/api/state', next);
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = 'Perfil guardado correctamente.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

async function saveAppearance() {
  if (!currentState) return;
  const next = structuredClone(currentState);
  next.position = $('position-select').value;
  next.scale = Number($('scale-range').value) / 100;
  next.opacity = Number($('opacity-range').value);
  try {
    const saved = await api('/api/state', next);
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = 'Apariencia aplicada.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

async function saveAutomation() {
  if (!currentState) return;
  const next = structuredClone(currentState);
  next.sessionResetMode = $('session-reset-mode').value;
  next.sessionIdleMinutes = Math.max(1, Math.min(720, Number($('session-idle-minutes').value) || 30));
  try {
    const saved = await api('/api/state', next);
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = 'Ajustes de automatización guardados.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

async function addResult(result) {
  try {
    const saved = await api('/api/result', { result });
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = result === 'win' ? 'Victoria registrada.' : 'Derrota registrada.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

async function undoLast() {
  if (!currentState) return;
  try {
    const saved = await api('/api/undo', { game: currentState.selectedGame });
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = 'Última partida deshecha.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

async function resetStats() {
  const game = currentState && currentState.selectedGame;
  if (!game || !window.confirm('¿Reiniciar victorias, derrotas y racha de ' + GAME_NAMES[game] + '?')) return;
  try {
    const saved = await api('/api/reset', { game });
    lastUpdatedAt = saved.updatedAt;
    render(saved);
    $('save-message').textContent = 'Estadísticas reiniciadas.';
  } catch (error) {
    $('save-message').textContent = error.message;
  }
}

$('save-profile').addEventListener('click', saveProfile);
$('main-picker').addEventListener('click', event => {
  const button = event.target.closest('.fighter-option');
  if (button) toggleMainPickerCharacter(button.dataset.name);
});
$('mains-input').addEventListener('input', () => {
  syncMainPicker(currentMainsFromInput());
  const count = currentMainsFromInput().length;
  $('picker-hint').textContent = count + '/3 personajes reconocidos en la lista.';
});
$('save-appearance').addEventListener('click', saveAppearance);
$('session-reset-mode').addEventListener('change', () => {
  $('session-idle-wrap').hidden = $('session-reset-mode').value !== 'idle';
  saveAutomation();
});
$('session-idle-minutes').addEventListener('change', saveAutomation);
$('ggst-connect').addEventListener('click', async () => {
  try {
    const saved = await api('/api/ggst-session', {
      token: $('ggst-token-input').value.trim(),
      playerId: $('ggst-player-id-input').value.trim()
    });
    lastUpdatedAt = saved.updatedAt;
    render(saved);
  } catch (error) {
    $('ggst-api-status').textContent = error.message;
  }
});
$('ggst-api-toggle').addEventListener('change', async () => {
  try {
    const saved = await api('/api/ggst-toggle', { enabled: $('ggst-api-toggle').checked });
    lastUpdatedAt = saved.updatedAt;
    render(saved);
  } catch (error) {
    $('ggst-api-status').textContent = error.message;
  }
});
$('add-win').addEventListener('click', () => addResult('win'));
$('add-loss').addEventListener('click', () => addResult('loss'));
$('undo-last').addEventListener('click', undoLast);
$('reset-stats').addEventListener('click', resetStats);
$('game-select').addEventListener('change', () => {
  const game = $('game-select').value;
  if (currentState) $('mains-input').value = currentState.profiles[game].mains.join(', ');
  renderMainPicker(currentMainsFromInput());
  syncMainPicker(currentMainsFromInput());
});
$('scale-range').addEventListener('input', () => $('scale-output').value = $('scale-range').value + '%');
$('opacity-range').addEventListener('input', () => $('opacity-output').value = $('opacity-range').value + '%');
refresh();
setInterval(refresh, 1500);