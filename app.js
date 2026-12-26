'use strict';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const audio = $('#audio');
const content = $('#content');
const panel = $('#sidepanel');
const dialog = $('#dialog');
const localArt = 'local.webp';
const state = { view:'home', tab:'queue', panelOpen:false, needle:'', filter:'all', current:null, queue:[], shuffle:false, repeat:'off' };
const records = new Map();
const pending = new Set();
let catalog = [];
let liked = new Set(pref('liked', []));
let playlists = pref('playlists', []);
let manualQueue = pref('manual-queue',[]);
if (!Array.isArray(manualQueue)) manualQueue = [];
let sleepTimer = pref('sleep-timer',null);
let sleepTimeout;
let sleepTicker;
let database;
let objectUrl;
let requestNumber = 0;
let playbackLoading = false;
let importing = false;
let podcastImport = false;
const podcastRates = [0.75,1,1.25,1.5,1.75,2];
let podcastRate = pref('podcast-rate',1);
if (!podcastRates.includes(podcastRate)) podcastRate = 1;
const podcastPositions = new Map(Object.entries(pref('podcast-positions',{})));
let podcastRestoreId;
let lastPodcastWrite = 0;
let lyricsTarget;
let installEvent;
let toastTimer;
let lastLyric = -1;
let autoSaving = false;

const safe = value => String(value ?? '').replace(/[&<>"']/g, mark => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[mark]);
const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
const attr = (key, value) => ' ' + key + '="' + safe(value) + '"';
const trackAttr = track => attr('data-id', track.id);
const button = (action, symbol, label, track, active = false) => '<button class="icon-button' + (active?' active':'') + '" data-act="' + action + '"' + (track ? trackAttr(track) : '') + attr('aria-label',label) + attr('title',label) + '>' + icon(symbol) + '</button>';
const clock = seconds => {
  const time = Math.max(0, Math.floor(Number(seconds) || 0));
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2,'0');
};
const all = () => [...catalog, ...[...records.values()].filter(record => record.blob && !catalog.some(track => track.id === record.id))];
const byId = id => all().find(track => track.id === id) || records.get(id);
const now = () => byId(state.current);
const art = (track, className = '') => '<img class="' + className + '" src="' + safe(track?.art || localArt) + '" alt="">';
const isPodcast = track => track?.kind === 'Podcast';
const isOpenTrack = track => track.license === 'CC0 1.0';
const artist = track => isPodcast(track) ? 'Podcast' : (track.artist || 'Local files');
const podcastPosition = id => Number(podcastPositions.get(id)) || 0;
const trackDetail = track => isPodcast(track) && podcastPosition(track.id) > 0 ?
  'Resume at ' + clock(podcastPosition(track.id)) : artist(track);
const isReady = id => Boolean(records.get(id)?.blob);
const isPlaying = id => id === state.current && !audio.paused;
const compactMedia = matchMedia('(max-width: 960px)');

function pref(key, fallback) {
  try { return JSON.parse(localStorage.getItem('vanta-' + key)) ?? fallback; } catch { return fallback; }
}
function savePref(key, value) {
  try { localStorage.setItem('vanta-' + key, JSON.stringify(value)); } catch {}
}
function notice(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 3400);
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('vanta-music',1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks',{keyPath:'id'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function dbRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    if (!database) { reject(new Error('Storage unavailable')); return; }
    const transaction = database.transaction('tracks', mode);
    const request = operation(transaction.objectStore('tracks'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}
async function storeRecord(record) {
  await dbRequest('readwrite', store => store.put(record));
  records.set(record.id, record);
}
async function patchRecord(id, fields) {
  let updated;
  await dbRequest('readwrite',store => {
    const request = store.get(id);
    request.onsuccess = () => {
      if (!request.result) return;
      updated = {...request.result,...fields};
      store.put(updated);
    };
    return request;
  });
  if (updated) records.set(id,updated);
  return updated;
}
function catalogAsset(path, extensions) {
  if (typeof path !== 'string' || !path.trim()) return false;
  try {
    const scope = new URL('./',location.href);
    const url = new URL(path,scope);
    return url.origin === scope.origin && url.pathname.startsWith(scope.pathname) &&
      !url.search && !url.hash && extensions.test(url.pathname);
  } catch { return false; }
}
async function loadCatalog() {
  try {
    const response = await fetch('catalog.json', {cache:'no-cache', signal:AbortSignal.timeout(6500)});
    if (!response.ok) return false;
    const entries = await response.json();
    if (!Array.isArray(entries)) return false;
    catalog = entries.filter(track => track && [track.id,track.title,track.audio,track.art].every(value => typeof value === 'string' && value.length) &&
      !track.id.startsWith('local-') && catalogAsset(track.audio,/\.(mp3|m4a|aac|ogg|opus|wav|flac|webm)$/i) &&
      catalogAsset(track.art,/\.(avif|gif|jpe?g|png|webp)$/i) &&
      (!track.released || new Date(track.released + 'T00:00:00+05:30') <= new Date()))
      .sort((first, second) => String(second.released || '').localeCompare(String(first.released || '')));
    return true;
  } catch { return false; }
}

function trackRow(track, compact = false, removable = false) {
  const selected = track.id === state.current;
  const title = (isPlaying(track.id) ? 'Pause ' : 'Play ') + track.title;
  return '<div class="track-row' + (selected?' current':'') + (removable?' manual-row':'') + '"><button class="track-button" data-act="' +
    (compact?'queue-play':'track') + '"' + trackAttr(track) + attr('aria-label',title) + '>' +
    art(track) + '<span class="track-text"><strong>' + safe(track.title) + '</strong><small>' + safe(trackDetail(track)) + '</small></span></button>' +
    (compact ? '' : button('like','heart',liked.has(track.id)?'Unlike track':'Like track',track,liked.has(track.id))) +
    '<span class="track-time">' + (track.duration ? clock(track.duration) : '—') + '</span>' +
    (removable ? button('queue-remove','close','Remove ' + track.title + ' from queue',track) :
      compact ? '' : button('menu','more','More options for ' + track.title,track)) + '</div>';
}
function trackCard(track) {
  return '<button class="card" data-act="track"' + trackAttr(track) + attr('aria-label',(isPlaying(track.id)?'Pause ':'Play ') + track.title) +
    '><span class="card-art">' + art(track) + '<span class="card-play">' + icon(isPlaying(track.id)?'pause':'play') +
    '</span></span><span class="card-caption"><strong>' + safe(track.title) + '</strong><small>' + safe(track.genre || artist(track)) + '</small></span></button>';
}
function viewTitle(title, detail) {
  return '<div class="view-title"><h1>' + safe(title) + '</h1>' + (detail?'<p class="muted">' + safe(detail) + '</p>':'') + '</div>';
}
function empty(copy, label, action) {
  return '<div class="empty"><p>' + safe(copy) + '</p>' + (action ? '<button class="quiet-button" data-act="' + action + '">' + safe(label) + '</button>' : '') + '</div>';
}
function list(items) { return '<div class="list">' + items.map(track => trackRow(track)).join('') + '</div>'; }
function home() {
  const featured = catalog.find(track => !isOpenTrack(track));
  const music = all().filter(track => !isPodcast(track));
  const openTracks = catalog.filter(isOpenTrack);
  const releases = catalog.filter(track => !isOpenTrack(track));
  return (featured ? '<div class="hero">' + art(featured) + '<div class="hero-marker">' + icon('brand') + 'Featured track</div><h1>' +
    safe(featured.title) + '</h1><p>' + safe(artist(featured)) + ' · ' + safe(featured.genre) + '</p><div class="hero-actions"><button class="primary" data-act="track"' +
    trackAttr(featured) + '>' + icon(isPlaying(featured.id)?'pause':'play') + (isPlaying(featured.id)?'Pause':'Play track') + '</button>' +
    button('download',isReady(featured.id)?'check':'down',isReady(featured.id)?'Remove offline copy':'Save offline',featured,isReady(featured.id)) + '</div></div>' :
    viewTitle('Discover','Explore the catalog or import music from your device.')) +
    '<section><div class="section-head"><h2>New Releases</h2><button class="text-button" data-act="refresh">Refresh</button></div>' +
    (releases.length ? '<div class="cards">' + releases.slice(0,6).map(trackCard).join('') + '</div>' : empty('The catalog is unavailable. You can still play tracks saved on this device.')) +
    '</section>' + (openTracks.length ? '<section><div class="section-head"><h2>Free Music</h2><button class="text-button" data-view="free">See all</button></div><div class="cards">' +
    openTracks.slice(0,3).map(trackCard).join('') + '</div></section>' : '') +
    '<section><div class="section-head"><h2>All Tracks</h2><button class="text-button" data-view="search">Browse</button></div>' +
    (music.length ? list(music.slice(0,8)) : empty('Import music to start listening.','Import music','import')) + '</section>';
}
function library() {
  const local = all().filter(track => track.local && !isPodcast(track));
  const saved = all().filter(track => liked.has(track.id));
  const buttons = '<div class="view-actions"><button class="quiet-button" data-view="favorites">' + icon('heart') + 'Liked songs</button><button class="quiet-button" data-view="offline">' +
    icon('down') + 'Offline</button><button class="quiet-button" data-view="podcasts">' + icon('podcast') +
    'Podcasts</button><button class="quiet-button" data-act="new-list">' + icon('plus') + 'New playlist</button><button class="quiet-button" data-act="install">' + icon('down') + 'Install app</button></div>';
  const groups = playlists.map(group => '<button class="quiet-button" data-view="playlist"' + attr('data-id',group.id) + '>' + icon('note') + safe(group.name) + '</button>').join('');
  return viewTitle('My Library','Your music, playlists and likes on this device.') + buttons + (groups ? '<section><div class="section-head"><h2>Playlists</h2></div><div class="view-actions">' + groups + '</div></section>' : '') +
    '<section><div class="section-head"><h2>Imported Music</h2></div>' + (local.length ? list(local) : empty('Add audio files from your device. Imported tracks are available offline.','Import music','import')) +
    '</section>' + (saved.length ? '<section><div class="section-head"><h2>Liked Songs</h2></div>' + list(saved.slice(0,5)) + '</section>' : '');
}
function podcastLibrary() {
  const episodes = all().filter(isPodcast);
  return viewTitle('Podcasts','Imported episodes are stored on this device for offline playback.') +
    '<div class="view-actions"><button class="quiet-button" data-act="import-podcast">' + icon('plus') +
    'Import episodes</button></div><section>' +
    (episodes.length ? list(episodes) : empty('Choose audio files to add your first episodes.')) + '</section>';
}
function freeMusic() {
  const tracks = all().filter(isOpenTrack);
  return viewTitle('Free Music','Public-domain recordings. Listen here or save a track for offline playback.') +
    '<section>' + (tracks.length ? list(tracks) : empty('Free Music is unavailable right now.')) + '</section>';
}
function results() {
  const query = state.needle.trim().toLowerCase();
  const items = all().filter(track => [track.title,artist(track),track.genre].some(field => String(field || '').toLowerCase().includes(query)));
  $('#search-results').innerHTML = items.length ? list(items) : empty('No matching tracks.');
}
function renderContent() {
  const choices = state.view === 'offline' ? [...records.values()].filter(record => record.blob).map(record => byId(record.id) || record) : all().filter(track => liked.has(track.id));
  const group = playlists.find(item => item.id === state.filter);
  if (state.view === 'search') {
    if (!$('#query')) content.innerHTML = viewTitle('Search') + '<label class="search-field">' + icon('search') + '<input id="query" type="search" aria-label="Search tracks, artists or genres" placeholder="Tracks, artists or genres" autocomplete="off" maxlength="200"></label><div id="search-results"></div>';
    if ($('#query').value !== state.needle) $('#query').value = state.needle;
    results();
  } else if (state.view === 'library') content.innerHTML = library();
  else if (state.view === 'podcasts') content.innerHTML = podcastLibrary();
  else if (state.view === 'free') content.innerHTML = freeMusic();
  else if (state.view === 'favorites' || state.view === 'offline') {
    const offline = state.view === 'offline';
    const autoSave = pref('auto-save-releases',null);
    const autoSaveControl = offline ? '<div class="view-actions"><button class="quiet-button" data-act="auto-save" aria-pressed="' +
      Boolean(autoSave) + '">' + icon(autoSave?'check':'down') + 'Auto-save new releases: ' + (autoSave?'On':'Off') +
      '</button></div><p class="muted autosave-note">New VANTA catalog tracks are saved on this device while the app is open and online.</p>' : '';
    content.innerHTML = viewTitle(offline?'Offline':'Liked Songs',offline?'Imported and downloaded tracks stored on this device.':'') + autoSaveControl +
      '<section>' + (choices.length ? list(choices) : empty(offline?'Import music or save a track for offline listening.':'Tap the heart next to a track to save it.')) + '</section>';
  } else if (state.view === 'playlist' && group) {
    const items = group.ids.map(byId).filter(Boolean);
    content.innerHTML = viewTitle(group.name, items.length + (items.length === 1 ? ' track' : ' tracks')) + '<div class="view-actions"><button class="quiet-button" data-act="delete-list">Delete playlist</button></div><section>' +
      (items.length ? list(items) : empty('Open a track’s menu to add it to this playlist.')) + '</section>';
  } else content.innerHTML = home();
  $$('nav [data-view]').forEach(node => {
    const mobile = node.closest('.mobile-nav');
    const active = node.dataset.view === state.view || (mobile && (
      (node.dataset.view === 'library' && ['favorites','playlist','podcasts'].includes(state.view)) ||
      (node.dataset.view === 'home' && state.view === 'free')));
    node.classList.toggle('active',Boolean(active));
    if (active) node.setAttribute('aria-current','page'); else node.removeAttribute('aria-current');
  });
}
function renderPanel() {
  const track = now();
  const lyricScroll = panel.dataset.track === state.current ? panel.querySelector('.lyrics')?.scrollTop : 0;
  panel.dataset.track = state.current || '';
  panel.classList.toggle('open', state.panelOpen);
  panel.inert = compactMedia.matches && !state.panelOpen;
  const close = button('hide-panel','close','Close playback panel').replace('icon-button','icon-button panel-only-close');
  const panelControls = '<div class="panel-controls">' + button('sleep','clock','Sleep timer',null,Boolean(sleepTimer)) + close + '</div>';
  const heading = '<div class="panel-top"><h2>Now playing</h2>' + panelControls + '</div>';
  if (!track) {
    panel.innerHTML = heading + empty('Choose a track to start listening.');
    return;
  }
  const tab = name => '<button data-act="' + name + '" aria-pressed="' + (state.tab === name) + '" class="' + (state.tab === name?'active':'') +
    '">' + (name === 'queue'?'Up Next':'Lyrics') + '</button>';
  const queuedManually = manualQueue.map(byId).filter(Boolean);
  const automatic = upcomingTracks().filter(id => !manualQueue.includes(id)).slice(0,10);
  const queue = (queuedManually.length ?
    '<div class="queue-heading"><h3>Added to queue</h3><button class="text-button" data-act="queue-clear">Clear added</button></div><div class="list panel-list">' +
      queuedManually.map(item => trackRow(item,true,true)).join('') + '</div>' : '') +
    (automatic.length ? '<div class="queue-heading"><h3>From your library</h3></div><div class="list panel-list">' +
      automatic.map(id => trackRow(byId(id),true)).join('') + '</div>' : '');

  const lines = records.get(track.id)?.lyrics || track.lyrics || [];
  const lyrics = lines.length ? '<div class="lyrics">' + lines.map((line,index) => line.time === null ?
    '<p class="lyric-line">' + safe(line.text) + '</p>' :
    '<button class="lyric-line" data-act="lyric-jump"' + attr('data-time',line.time) + attr('data-line',index) + '>' + safe(line.text) + '</button>').join('') + '</div>' :
    empty(track.kind === 'Instrumental' ? 'This track is instrumental.' : 'Add an LRC file to highlight each line as the song plays. You can also add a plain TXT file.');
  const podcastControls = isPodcast(track) ?
    '<div class="podcast-controls"><button class="quiet-button" data-act="podcast-back" aria-label="Back 15 seconds">−15s</button>' +
    '<button class="quiet-button" data-act="podcast-speed" aria-label="Podcast speed">' + podcastRate + '×</button>' +
    '<button class="quiet-button" data-act="podcast-forward" aria-label="Forward 30 seconds">+30s</button></div>' : '';
  panel.innerHTML = heading + art(track,'panel-art') +
    '<h3 class="panel-name">' + safe(track.title) + '</h3><p class="panel-artist">' + safe(artist(track)) +
    '</p>' + podcastControls + '<div class="panel-tabs">' + tab('queue') + tab('lyrics') + '</div>' +
    (state.tab === 'queue' ? queue || empty('No upcoming tracks.') : lyrics) +
    '<div class="panel-actions">' + (state.tab === 'lyrics' ? '<button class="quiet-button" data-act="attach"' + trackAttr(track) + '>' + icon('upload') + 'Add lyrics</button>' :
    button('like','heart',liked.has(track.id)?'Unlike track':'Like track',track,liked.has(track.id)) +
    button(track.local?'menu':'download',isReady(track.id)?'check':'down',track.local?'Imported track options':isReady(track.id)?'Remove offline copy':'Save offline',track,isReady(track.id))) + '</div>';
  if (lyricScroll) panel.querySelector('.lyrics')?.scrollTo({top:lyricScroll});
  lastLyric = -1;
  updateLyrics(false);
}
function renderPlayer() {
  const track = now();
  $('#track-info').innerHTML = art(track) + '<span><strong>' + safe(track?.title || 'Choose a track') + '</strong><small>' + safe(track ? artist(track) : 'VANTA') + '</small></span>';
  const play = $('.play-main');
  play.innerHTML = icon(audio.paused?'play':'pause');
  play.setAttribute('aria-label',audio.paused?'Play':'Pause');
  play.disabled = !track;
  const like = $('[data-current]');
  like.classList.toggle('active',liked.has(state.current));
  like.setAttribute('aria-pressed',String(liked.has(state.current)));
  like.disabled = !track;
  const shuffle = $('.controls [data-act=shuffle]');
  shuffle.classList.toggle('active',state.shuffle);
  shuffle.setAttribute('aria-pressed',String(state.shuffle));
  const repeat = $('.controls [data-act=repeat]');
  repeat.classList.toggle('active',state.repeat !== 'off');
  repeat.setAttribute('aria-label','Repeat: ' + state.repeat);
  repeat.title = 'Repeat: ' + state.repeat;
  repeat.textContent = '';
  repeat.innerHTML = icon('repeat') + (state.repeat === 'one' ? '<sup>1</sup>' : '');
  const sleep = $('.player-tools [data-act=sleep]');
  sleep.classList.toggle('active',Boolean(sleepTimer));
  sleep.setAttribute('aria-pressed',String(Boolean(sleepTimer)));
  const mute = $('[data-act=mute]');
  mute.setAttribute('aria-pressed', String(audio.muted));
  mute.classList.toggle('active', audio.muted);
  updateTime();
}
function render() {
  renderContent();
  renderPanel();
  renderPlayer();
}
function go(view, id) {
  const changed = state.view !== view || (id && id !== state.filter);
  state.view = view;
  if (id) state.filter = id;
  if (changed) state.needle = '';
  if (compactMedia.matches) state.panelOpen = false;
  render();
  if (changed) window.scrollTo(0,0);
  if (view === 'search') $('#query').focus();
}
function upcomingTracks() {
  const valid = state.queue.filter(id => byId(id));
  const currentIndex = valid.indexOf(state.current);
  const upcoming = valid.slice(currentIndex + 1);
  if (state.repeat === 'all') upcoming.push(...valid.slice(0,currentIndex));
  return upcoming;
}
function queued() {
  return [...new Set([...manualQueue.filter(id => byId(id)),...upcomingTracks()])];
}
function setManualQueue(ids) {
  manualQueue = ids;
  savePref('manual-queue',ids);
}
function playQueued(track) {
  if (!track) return;
  if (manualQueue.includes(track.id)) {
    setManualQueue(manualQueue.filter(id => id !== track.id));
    const automatic = upcomingTracks().filter(id => id !== track.id);
    state.queue = [state.current,track.id,...automatic].filter(Boolean);
  }
  playTrack(track);
}
function contextTracks(track) {
  const group = playlists.find(item => item.id === state.filter);
  const items = state.view === 'playlist' && group ? group.ids.map(byId).filter(Boolean) :
    state.view === 'offline' ? [...records.values()].filter(record => record.blob) :
    state.view === 'favorites' ? all().filter(item => liked.has(item.id)) :
    state.view === 'free' ? all().filter(isOpenTrack) : all();
  const ids = items.filter(item => isPodcast(item) === isPodcast(track)).map(item => item.id);
  return ids.includes(track.id) ? ids : [track.id,...ids];
}
function shuffled(ids) {
  const list = [...ids];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i+1));
    [list[i],list[j]] = [list[j],list[i]];
  }
  return list;
}
function rememberPodcast(force = false) {
  const id = audio.dataset.id;
  if (!isPodcast(byId(id)) || podcastRestoreId === id || !Number.isFinite(audio.duration)) return;
  const current = Math.floor(audio.currentTime);
  const seconds = audio.ended || current < 1 || audio.duration-audio.currentTime < 0.25 ? 0 : current;
  if ((!force && Date.now()-lastPodcastWrite < 4000) || podcastPosition(id) === seconds) return;
  if (seconds) podcastPositions.set(id,seconds); else podcastPositions.delete(id);
  lastPodcastWrite = Date.now();
  savePref('podcast-positions',Object.fromEntries(podcastPositions));
}
function applyPodcastRate(track) {
  const rate = isPodcast(track) ? podcastRate : 1;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}
function restorePodcastPosition() {
  if (podcastRestoreId !== audio.dataset.id || !podcastRestoreId) return;
  const seconds = podcastPosition(podcastRestoreId);
  podcastRestoreId = undefined;
  if (seconds > 0 && seconds < audio.duration-0.25) seek(seconds);
}
async function playTrack(track, resetQueue = false) {
  if (!track) return;
  if (audio.dataset.id !== track.id) rememberPodcast(true);
  if (resetQueue) {
    const context = contextTracks(track);
    state.queue = state.shuffle ? [track.id,...shuffled(context.filter(id => id !== track.id))] : context;
  }
  const token = ++requestNumber;
  state.current = track.id;
  savePref('current', track.id);
  if (audio.dataset.id !== track.id || audio.error) {
    playbackLoading = true;
    audio.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    const blob = records.get(track.id)?.blob;
    if (blob) objectUrl = URL.createObjectURL(blob);
    if (!objectUrl && !track.audio) {
      playbackLoading = false;
      audio.removeAttribute('src');
      delete audio.dataset.id;
      render();
      notice('This audio file is unavailable on this device.');
      return;
    }
    podcastRestoreId = isPodcast(track) ? track.id : undefined;
    audio.dataset.id = track.id;
    audio.src = objectUrl || track.audio;
  }
  try {
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({title:track.title,artist:artist(track),artwork:[{src:new URL(track.art || localArt,document.baseURI).href}]});
    }
  } catch {}
  applyPodcastRate(track);
  try {
    await audio.play();
  } catch (error) {
    if (token === requestNumber && error.name !== 'AbortError') notice(!navigator.onLine ? 'Save this track before listening offline.' : 'This track could not play. Check the file or try again.');
  } finally {
    if (token === requestNumber) {
      playbackLoading = false;
      render();
    }
  }
}
function togglePlay(track = now(), resetQueue = false) {
  if (!track) return;
  if (track.id === state.current && !audio.paused) {
    requestNumber++;
    playbackLoading = false;
    audio.pause();
  } else playTrack(track,resetQueue || !state.queue.length);
}
function next(automatic = false) {
  if (automatic && state.repeat === 'one' && now()) {
    audio.currentTime = 0;
    playTrack(now());
    return;
  }
  const candidates = queued();
  const id = navigator.onLine ? candidates[0] : candidates.find(isReady);
  if (id) playQueued(byId(id));
  else if (!automatic) {
    const first = state.repeat === 'all' && state.queue.length === 1 ? now() : null;
    if (first && (navigator.onLine || isReady(first.id))) { audio.currentTime = 0; playTrack(first); }
    else notice('No more tracks in the queue.');
  } else if (state.repeat === 'all' && state.queue.length === 1 && now()) {
    audio.currentTime = 0;
    playTrack(now());
  }
}
function previous() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  const ids = state.queue.slice(0,Math.max(0,state.queue.indexOf(state.current))).reverse();
  const id = navigator.onLine ? ids[0] : ids.find(isReady);
  if (id) playTrack(byId(id)); else seek(0);
}
function updateLyrics(center = true) {
  if (state.tab !== 'lyrics' || panel.inert) return;
  let active = -1;
  for (const line of panel.querySelectorAll('[data-line]')) {
    if (Number(line.dataset.time) <= audio.currentTime && audio.dataset.id === state.current) active = Number(line.dataset.line);
    else break;
  }
  if (active === lastLyric) return;
  const previousLine = panel.querySelector('.lyric-line.active');
  previousLine?.classList.remove('active');
  previousLine?.removeAttribute('aria-current');
  const line = panel.querySelector('[data-line="' + active + '"]');
  if (line) {
    line.classList.add('active');
    line.setAttribute('aria-current','true');
    const parent = line.parentElement;
    const relative = line.getBoundingClientRect().top - parent.getBoundingClientRect().top;
    if (center || relative < 0 || relative + line.offsetHeight > parent.clientHeight) {
      parent.scrollTop += relative - parent.clientHeight / 2 + line.offsetHeight / 2;
    }
  }
  lastLyric = active;
}
function updateTime() {
  checkSleepTimer();
  const currentMedia = Boolean(state.current && state.current === audio.dataset.id);
  const duration = currentMedia && Number.isFinite(audio.duration) ? audio.duration : now()?.duration || 0;
  const elapsed = currentMedia ? audio.currentTime : 0;
  const percent = duration ? elapsed/duration : 0;
  $('#elapsed').textContent = clock(elapsed);
  $('#duration').textContent = clock(Math.round(duration));
  for (const slider of [$('#progress'),$('#mobile-progress')]) {
    slider.value = Math.round(percent*1000);
    slider.style.setProperty('--fill', percent*100 + '%');
  }
  updateLyrics();
}
function seek(seconds) {
  if (!Number.isFinite(audio.duration)) return;
  audio.currentTime = Math.min(audio.duration,Math.max(0,seconds));
  updateTime();
}

function parseLyrics(text) {
  const timed = [];
  const plain = [];
  const offset = Number(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0) / 1000;
  for (const raw of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const matches = [...raw.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (matches.length) {
      const lyric = raw.slice(matches.at(-1).index + matches.at(-1)[0].length).trim();
      for (const [,minutes,seconds,fraction] of matches) {
        timed.push({time:Math.max(0,Number(minutes)*60 + Number(seconds) + Number('0.' + (fraction || 0)) + offset),text:lyric || '♫'});
      }
    } else if (raw.trim() && !/^\[[a-z]+:/i.test(raw)) {
      plain.push({time:null,text:raw.trim()});
    }
  }
  return timed.length ? timed.sort((a,b) => a.time-b.time) : plain;
}
async function attachLyrics(track, file) {
  if (file.size > 512000) throw new Error('Lyrics file is too large.');
  const lines = parseLyrics(await file.text());
  if (!lines.length) throw new Error('The lyrics file is empty.');
  await storeRecord({...track,...records.get(track.id),lyrics:lines});
}
const baseName = name => name.replace(/\.[^.]+$/,'');
const audioPattern = /\.(mp3|m4a|aac|ogg|opus|wav|flac|aiff|webm)$/i;
async function importFiles(files, podcast = false) {
  if (importing) { notice('An import is already running.'); return; }
  importing = true;
  let added = 0;
  let failed = 0;
  let synced = 0;
  const incoming = Array.from(files);
  try {
    const tracksByFilename = new Map([...records.values()].filter(track => track.local).map(track => [track.title.toLowerCase(),track]));
    for (const file of incoming.filter(item => item.type.startsWith('audio/') || audioPattern.test(item.name))) {
      const title = baseName(file.name);
      const duplicate = [...records.values()].find(item => item.local && item.filename === file.name && item.blob?.size === file.size && item.modified === file.lastModified);
      if (duplicate) continue;
      const mime = file.type || ({mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/ogg',flac:'audio/flac',aiff:'audio/aiff',webm:'audio/webm'})[file.name.split('.').pop().toLowerCase()];
      const record = {id:'local-' + crypto.randomUUID(),title,artist:'Local files',kind:podcast?'Podcast':undefined,art:localArt,local:true,filename:file.name,modified:file.lastModified,blob:file.type?file:new Blob([file],{type:mime})};
      try { await storeRecord(record); tracksByFilename.set(title.toLowerCase(),record); added++; } catch { failed++; }
    }
    for (const file of incoming.filter(item => /\.(lrc|txt)$/i.test(item.name))) {
      const track = tracksByFilename.get(baseName(file.name).toLowerCase());
      if (!track) { failed++; continue; }
      try { await attachLyrics(track,file); synced++; } catch { failed++; }
    }
    if (added || synced) {
      if (!now()) {
        state.current = [...records.values()].find(track => track.local)?.id || null;
        state.queue = all().map(track => track.id);
      }
      go(podcast?'podcasts':'library');
    }
    notice((added || synced) ? added + (podcast?' episodes imported':' tracks imported') + (synced?' · ' + synced + ' lyric files added':'') + (failed?' · '+failed+' skipped':'') :
      failed ? 'Import failed. Check available storage and match lyric filenames to tracks.' : 'No new supported audio files selected.');
  } finally { importing = false; }
}
async function offlineCopy(track, automatic = false) {
  if (!track || track.local || pending.has(track.id)) return false;
  if (automatic && isReady(track.id)) return true;
  pending.add(track.id);
  const wasSaved = isReady(track.id);
  try {
    if (wasSaved) {
      const record = {...records.get(track.id)};
      delete record.blob;
      if (record.lyrics?.length) await storeRecord(record);
      else {
        await dbRequest('readwrite',store => store.delete(track.id));
        records.delete(track.id);
      }
      notice('Offline copy removed.');
    } else {
      if (!track.audio) throw new Error('Audio unavailable');
      if (!automatic) notice('Saving for offline listening…');
      const response = await fetch(track.audio,{signal:AbortSignal.timeout(30000)});
      if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Audio unavailable');
      const blob = await response.blob();
      if (!blob.size) throw new Error('Empty audio response');
      if (automatic && !pref('auto-save-releases',null)) return false;
      await storeRecord({...track,...records.get(track.id),blob});
      navigator.storage?.persist?.().catch(() => {});
      if (!automatic) notice('Saved for offline listening.');
    }
    return true;
  } catch {
    if (!automatic) notice(wasSaved?'The offline copy could not be removed.':'Could not save offline. Check your connection and available storage.');
    return false;
  } finally {
    pending.delete(track.id);
    if (!automatic) render();
  }
}

function showDialog(title, body) {
  $('#dialog-content').innerHTML = '<div class="panel-top"><h2>' + safe(title) + '</h2>' + button('close-dialog','close','Close') + '</div>' + body;
  if (!dialog.open) dialog.showModal();
}
const menuItem = (action, symbol, label, track) => '<button class="menu-action" data-act="' + action + '"' + (track ? trackAttr(track):'') + '>' + icon(symbol) + safe(label) + '</button>';
function sleepLabel() {
  if (!sleepTimer) return 'Timer off';
  if (sleepTimer.mode === 'track') return 'Stops at the end of the track';
  return 'Pauses in ' + clock(Math.ceil((sleepTimer.ends-Date.now())/1000));
}
function updateSleepLabel() {
  const status = $('#sleep-status');
  if (status) status.textContent = sleepLabel();
}
function showSleepTimer() {
  const options = [5,15,30,45,60,'track'];
  showDialog('Sleep timer','<p id="sleep-status">' + safe(sleepLabel()) + '</p><div class="sleep-options">' +
    options.map(value => '<button class="quiet-button" data-act="sleep-set"' + attr('data-minutes',value) +
      (value === 'track' && !now()?' disabled':'') + '>' + (value === 'track'?'End of track':value + ' min') + '</button>').join('') +
    '</div>' + (sleepTimer ? menuItem('sleep-cancel','close','Turn off timer') : ''));
}
function setSleepTimer(timer) {
  clearTimeout(sleepTimeout);
  clearInterval(sleepTicker);
  sleepTimer = timer;
  savePref('sleep-timer',timer);
  if (timer?.mode === 'time') {
    sleepTimeout = setTimeout(checkSleepTimer,Math.max(0,timer.ends-Date.now()));
    sleepTicker = setInterval(updateSleepLabel,1000);
  }
  renderPlayer();
  renderPanel();
  updateSleepLabel();
}
function finishSleepTimer() {
  requestNumber++;
  playbackLoading = false;
  audio.pause();
  setSleepTimer(null);
  notice('Sleep timer finished. Playback paused.');
}
function checkSleepTimer() {
  if (sleepTimer?.mode !== 'time' || Date.now() < sleepTimer.ends) return false;
  finishSleepTimer();
  return true;
}
function trackMenu(track) {
  const group = state.view === 'playlist' ? playlists.find(item => item.id === state.filter) : null;
  const credit = isOpenTrack(track) && typeof track.source === 'string' &&
    /^https:\/\/(freemusicarchive\.org|uncommonear\.com)\//.test(track.source) ?
    '<p>' + safe(artist(track)) + ' · <a class="credit-link" target="_blank" rel="noopener noreferrer"' +
      attr('href',track.source) + '>CC0 1.0 source</a></p>' : '';
  showDialog(track.title,credit +
    menuItem('queue-next','queue','Play next',track) +
    menuItem('queue-add','plus','Add to queue',track) +
    menuItem('like','heart',liked.has(track.id)?'Unlike track':'Like track',track) +
    (track.local?'':menuItem('download',isReady(track.id)?'check':'down',isReady(track.id)?'Remove offline copy':'Save offline',track)) +
    menuItem('attach','lyrics','Add lyrics',track) +
    (track.local?menuItem('podcast-classify','podcast',isPodcast(track)?'Move to music':'Mark as podcast',track):'') +
    menuItem('add-list','plus','Add to playlist',track) +
    (group?menuItem('drop-list','close','Remove from this playlist',track):'') +
    (track.local?menuItem('remove-import','close','Remove imported track',track):''));
}
function playlistPicker(track) {
  showDialog('Add to playlist',playlists.map(group =>
    '<button class="menu-action" data-act="put-list"' + trackAttr(track) + attr('data-list',group.id) + '>' + icon('note') + safe(group.name) + '</button>'
  ).join('') + menuItem('new-list','plus','New playlist',track));
}
function newPlaylist(track) {
  showDialog('New playlist','<form id="list-form"' + (track?trackAttr(track):'') + '><label class="search-field"><input name="name" aria-label="Playlist name" placeholder="Playlist name" required maxlength="60"></label><button class="primary">Create playlist</button></form>');
  $('#list-form input').focus();
}
function persistLists() { savePref('playlists',playlists); }
async function removeImport(track) {
  if (!track.local) return;
  try {
    await dbRequest('readwrite',store => store.delete(track.id));
    records.delete(track.id);
    if (podcastPositions.delete(track.id)) savePref('podcast-positions',Object.fromEntries(podcastPositions));
    state.queue = state.queue.filter(id => id !== track.id);
    setManualQueue(manualQueue.filter(id => id !== track.id));
    liked.delete(track.id);
    savePref('liked',[...liked]);
    playlists = playlists.map(group => ({...group,ids:group.ids.filter(id => id !== track.id)}));
    persistLists();
    if (state.current === track.id) {
      requestNumber++;
      audio.pause();
      delete audio.dataset.id;
      audio.removeAttribute('src');
      audio.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      playbackLoading = false;
      state.current = all()[0]?.id || null;
      savePref('current',state.current);
    }
    notice('Imported copy removed from VANTA.');
    render();
  } catch { notice('The imported copy could not be removed.'); }
}
function openPanel(tab) {
  state.tab = tab;
  state.panelOpen = true;
  renderPanel();
}
async function install() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
    notice('You’re using the installed app.');
  } else if (installEvent) {
    const prompt = installEvent;
    installEvent = undefined;
    try { await prompt.prompt(); } catch { notice('Use your browser menu to install VANTA.'); }
  } else showDialog('Install VANTA','<p>On Android, open Chrome’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p><p>On iPhone, open this page in Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</p>');
}

document.addEventListener('click', async event => {
  const node = event.target.closest('button[data-act],button[data-view]');
  if (!node) return;
  if (node.dataset.view) { go(node.dataset.view,node.dataset.id); return; }
  const action = node.dataset.act;
  const track = node.dataset.id ? byId(node.dataset.id) : now();
  if (dialog.open && !['menu','add-list','new-list','remove-import','delete-list'].includes(action)) dialog.close();
  switch (action) {
    case 'track': togglePlay(track,track?.id !== state.current); break;
    case 'play': togglePlay(); break;
    case 'prev': previous(); break;
    case 'next': next(); break;
    case 'shuffle': {
      state.shuffle = !state.shuffle;
      const ids = [...new Set(state.queue.length ? state.queue : now() ? contextTracks(now()) : [])];
      state.queue = state.shuffle ? [state.current,...shuffled(ids.filter(id => id !== state.current))].filter(Boolean) : ids;
      notice(state.shuffle?'Shuffle on.':'Shuffle off.');
      render();
      break;
    }
    case 'repeat':
      state.repeat = {off:'all',all:'one',one:'off'}[state.repeat];
      notice({off:'Repeat off.',all:'Repeating the queue.',one:'Repeating this track.'}[state.repeat]);
      render();
      break;
    case 'mute': audio.muted = !audio.muted; renderPlayer(); break;
    case 'like':
      if (!track) break;
      if (liked.has(track.id)) liked.delete(track.id); else liked.add(track.id);
      savePref('liked',[...liked]);
      notice(liked.has(track.id)?'Added to Liked Songs.':'Removed from Liked Songs.');
      render();
      break;
    case 'download': offlineCopy(track); break;
    case 'auto-save': {
      if (pref('auto-save-releases',null)) {
        savePref('auto-save-releases',null);
        notice('Auto-save turned off.');
      } else if (!database || !catalog.length || !navigator.onLine) {
        notice('Open the catalog online before turning on auto-save.');
      } else {
        savePref('auto-save-releases',catalog.map(item => item.id));
        navigator.storage?.persist?.().catch(() => {});
        notice('New catalog releases will be saved on this device.');
      }
      renderContent();
      break;
    }
    case 'import':
    case 'import-podcast':
      podcastImport = action === 'import-podcast';
      $('#audio-input').click();
      break;
    case 'podcast-classify': {
      if (!track?.local) break;
      try {
        const podcast = !isPodcast(track);
        if (!await patchRecord(track.id,{kind:podcast?'Podcast':undefined})) break;
        if (audio.dataset.id === track.id) applyPodcastRate(byId(track.id));
        go(podcast?'podcasts':'library');
        notice(podcast?'Moved to Podcasts.':'Moved to Music.');
      } catch { notice('Could not move this file.'); }
      break;
    }
    case 'podcast-speed':
      showDialog('Podcast speed','<div class="sleep-options">' + podcastRates.map(rate =>
        '<button class="quiet-button" data-act="podcast-rate"' + attr('data-rate',rate) + attr('aria-pressed',rate===podcastRate) +
        '>' + rate + '×</button>').join('') + '</div>');
      break;
    case 'podcast-rate':
      if (!podcastRates.includes(Number(node.dataset.rate))) break;
      podcastRate = Number(node.dataset.rate);
      savePref('podcast-rate',podcastRate);
      if (audio.dataset.id === state.current) applyPodcastRate(track);
      renderPanel();
      break;
    case 'podcast-back':
    case 'podcast-forward':
      if (audio.dataset.id === state.current) seek(audio.currentTime + (action==='podcast-back'?-15:30));
      break;
    case 'queue': openPanel('queue'); break;
    case 'sleep': showSleepTimer(); break;
    case 'sleep-set': {
      const option = node.dataset.minutes;
      if (option === 'track' && !now()) break;
      setSleepTimer(option === 'track' ? {mode:'track'} : {mode:'time',ends:Date.now()+Number(option)*60000});
      notice(option === 'track'?'Playback will stop when the track ends.':'Sleep timer set for ' + option + ' minutes.');
      break;
    }
    case 'sleep-cancel': setSleepTimer(null); notice('Sleep timer off.'); break;
    case 'lyrics': openPanel('lyrics'); break;
    case 'now':
      if (compactMedia.matches) openPanel(state.tab); else panel.scrollTo({top:0,behavior:'smooth'});
      break;
    case 'hide-panel':
      state.panelOpen = false;
      renderPanel();
      $('#track-info').focus();
      break;
    case 'queue-next':
    case 'queue-add': {
      if (!track || track.id === state.current) { notice('This is the current track.'); break; }
      if (action === 'queue-add' && manualQueue.includes(track.id)) { notice('Already in your queue.'); break; }
      const remaining = manualQueue.filter(id => id !== track.id);
      setManualQueue(action === 'queue-next' ? [track.id,...remaining] : [...remaining,track.id]);
      notice(action === 'queue-next' ? 'Added to play next.' : 'Added to queue.');
      renderPanel();
      break;
    }
    case 'queue-play':
      if (track?.id === state.current) togglePlay(track); else playQueued(track);
      break;
    case 'queue-remove':
      setManualQueue(manualQueue.filter(id => id !== track?.id));
      renderPanel();
      break;
    case 'queue-clear': setManualQueue([]); renderPanel(); break;
    case 'menu': if (track) trackMenu(track); break;
    case 'attach':
      if (!track) break;
      lyricsTarget = track.id;
      $('#lyrics-input').click();
      break;
    case 'lyric-jump':
      if (!track) break;
      if (audio.dataset.id !== track.id) await playTrack(track);
      if (audio.dataset.id === track.id) seek(Number(node.dataset.time));
      break;
    case 'new-list': newPlaylist(node.dataset.id ? track : null); break;
    case 'add-list': if (track) playlistPicker(track); break;
    case 'put-list': {
      const group = playlists.find(item => item.id === node.dataset.list);
      if (!group || !track) break;
      if (!group.ids.includes(track.id)) group.ids.push(track.id);
      persistLists();
      renderContent();
      notice('Saved to ' + group.name + '.');
      break;
    }
    case 'drop-list': {
      const group = playlists.find(item => item.id === state.filter);
      if (!group || !track) break;
      group.ids = group.ids.filter(id => id !== track.id);
      persistLists();
      renderContent();
      notice('Removed from the playlist.');
      break;
    }
    case 'delete-list':
      showDialog('Delete playlist?', '<p>Your audio files and liked songs stay in your library.</p>' + menuItem('confirm-delete-list','close','Delete playlist'));
      break;
    case 'confirm-delete-list':
      playlists = playlists.filter(item => item.id !== state.filter);
      persistLists();
      go('library');
      notice('Playlist deleted.');
      break;
    case 'remove-import':
      if (track?.local) showDialog('Remove imported track?', '<p>This removes VANTA’s copy from this device.</p>' + menuItem('confirm-remove-import','close','Remove from VANTA',track));
      break;
    case 'confirm-remove-import': if (track) removeImport(track); break;
    case 'install': install(); break;
    case 'refresh': {
      node.disabled = true;
      const refreshed = await loadCatalog();
      if (!state.current && all().length) state.current = all()[0].id;
      notice(refreshed && navigator.onLine?'Catalog refreshed.':'Showing the catalog stored on this device.');
      render();
      if (refreshed) saveNewReleases();
      break;
    }
  }
});
document.addEventListener('submit',event => {
  if (event.target.id !== 'list-form') return;
  event.preventDefault();
  const form = event.target;
  const name = new FormData(form).get('name').trim();
  if (!name) { notice('Enter a playlist name.'); return; }
  const group = {id:crypto.randomUUID(),name,ids:form.dataset.id ? [form.dataset.id] : []};
  playlists.push(group);
  persistLists();
  dialog.close();
  go('playlist',group.id);
});
document.addEventListener('input',event => {
  if (event.target.id === 'query') {
    state.needle = event.target.value;
    results();
  }
});
document.addEventListener('keydown',event => {
  if (event.target.matches('input,textarea,button,[contenteditable]') || dialog.open || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === '/') { event.preventDefault(); go('search'); }
  else if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
});
$('#audio-input').addEventListener('change',event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (files.length) importFiles(files,podcastImport);
  podcastImport = false;
});
$('#lyrics-input').addEventListener('change',async event => {
  const file = event.target.files[0];
  const track = byId(lyricsTarget);
  event.target.value = '';
  if (!track || !file) return;
  try {
    await attachLyrics(track,file);
    if (track.id === state.current) openPanel('lyrics');
    notice('Lyrics saved on this device.');
  } catch (error) {
    notice(error.message || 'Could not save the lyrics file.');
  }
});
for (const selector of ['#progress','#mobile-progress']) {
  $(selector).addEventListener('input',event => seek(audio.duration * Number(event.target.value)/1000));
}
const volume = $('#volume');
const initialVolume = Number(pref('volume',80));
audio.volume = Number.isFinite(initialVolume) ? Math.min(100,Math.max(0,initialVolume))/100 : .8;
volume.value = Math.round(audio.volume*100);
volume.style.setProperty('--fill',volume.value + '%');
volume.addEventListener('input',event => {
  audio.volume = Number(event.target.value)/100;
  if (audio.muted) audio.muted = false;
  savePref('volume',Number(event.target.value));
  volume.style.setProperty('--fill',event.target.value + '%');
  renderPlayer();
});
for (const name of ['timeupdate','durationchange','loadedmetadata','seeked']) audio.addEventListener(name,updateTime);
audio.addEventListener('timeupdate',() => rememberPodcast());
audio.addEventListener('seeked',() => rememberPodcast(true));
window.addEventListener('pagehide',() => rememberPodcast(true));
document.addEventListener('visibilitychange',() => { if (document.hidden) rememberPodcast(true); });
audio.addEventListener('loadedmetadata',async () => {
  restorePodcastPosition();
  const record = records.get(audio.dataset.id);
  if (!record?.local || record.duration || !Number.isFinite(audio.duration)) return;
  try { await patchRecord(record.id,{duration:audio.duration}); renderContent(); } catch {}
});
for (const name of ['play','pause']) {
  audio.addEventListener(name,() => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused?'paused':'playing';
    if (name === 'pause') rememberPodcast(true);
    if (!playbackLoading) render();
  });
}
audio.addEventListener('ended',() => {
  rememberPodcast(true);
  if (sleepTimer?.mode === 'track') finishSleepTimer();
  else if (!checkSleepTimer()) next(true);
  render();
});
audio.addEventListener('error',() => {
  if (!playbackLoading && audio.getAttribute('src')) notice('Playback stopped because the audio file could not be read.');
});
if ('mediaSession' in navigator) {
  const actions = {play:()=>playTrack(now()),pause:()=>audio.pause(),previoustrack:previous,nexttrack:()=>next(),seekto:detail=>seek(detail.seekTime)};
  for (const [action,handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action,handler); } catch {}
  }
}
async function saveNewReleases() {
  const saved = pref('auto-save-releases',null);
  if (!Array.isArray(saved) || autoSaving || !database || !navigator.onLine) return;
  const known = new Set(saved);
  const releases = catalog.filter(track => !known.has(track.id));
  if (!releases.length) return;
  autoSaving = true;
  let count = 0;
  try {
    for (const track of releases) {
      if (!pref('auto-save-releases',null)) break;
      if (await offlineCopy(track,true)) {
        const current = pref('auto-save-releases',null);
        if (!Array.isArray(current)) break;
        savePref('auto-save-releases',[...new Set([...current,track.id])]);
        count++;
      }
    }
  } finally {
    autoSaving = false;
    if (count) {
      render();
      notice(count === 1?'New release saved for offline listening.':count + ' new releases saved for offline listening.');
    }
  }
}
async function refreshIfChanged() {
  if (document.hidden || !navigator.onLine) return;
  const previous = JSON.stringify(catalog);
  if (await loadCatalog() && JSON.stringify(catalog) !== previous) {
    if (!now()) state.current = all()[0]?.id || null;
    if (audio.paused && now()) state.queue = contextTracks(now());
    render();
  }
  saveNewReleases();
}
function connection() {
  const node = $('#connection');
  node.classList.toggle('offline',!navigator.onLine);
  node.querySelector('span').textContent = navigator.onLine?'Online':'Offline';
}
window.addEventListener('online',connection);
window.addEventListener('online',refreshIfChanged);
document.addEventListener('visibilitychange',refreshIfChanged);
document.addEventListener('visibilitychange',checkSleepTimer);
window.addEventListener('pageshow',checkSleepTimer);
window.addEventListener('offline',connection);
compactMedia.addEventListener('change',renderPanel);
window.addEventListener('beforeinstallprompt',event => { event.preventDefault(); installEvent = event; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
async function init() {
  connection();
  const loadLocal = async () => {
    try {
      database = await openDatabase();
      for (const record of await dbRequest('readonly',store => store.getAll())) records.set(record.id,record);
    } catch { notice('Device storage is unavailable. Offline saves are disabled.'); }
  };
  await Promise.all([loadCatalog(),loadLocal()]);
  state.current = byId(pref('current',null))?.id || all()[0]?.id || null;
  state.queue = now() ? contextTracks(now()) : [];
  setSleepTimer(sleepTimer?.mode === 'time' && sleepTimer.ends <= Date.now() ? null : sleepTimer);
  render();
  saveNewReleases();
  setInterval(refreshIfChanged,60000);
}
init();
