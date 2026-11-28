import {setupAutoSync} from './auto-sync.js';
import {setupDriveSync} from './drive-sync.js';
import {setupEdgeScroll} from './edge-scroll.js';
import {titleCover} from './covers.js';
import {searchIndex,resolveIds} from './index-client.js';
import {setupSharing} from './share.js';
import {setupPreferences} from './preference-v4.js';
import {GENRES,SORTS,matchesGenre,sortTitles} from './discovery.js';
import {lookupCatalogTitle,setupProviderCatalog} from './provider-catalog.js';
import {setupAppearance} from './appearance.js';
import {ALL_ORIGINS,ORIGIN_REGIONS,WESTERN_ORIGIN,loadOrigins,matchesOrigin} from './regions.js';
import {loadTitleDetails} from './title-details.js';
setupAppearance({isBack,moveFocus,splitRows,onLayoutChange:renderLibrary});
const home = document.querySelector('#home');
setupEdgeScroll(home);
const viewer = document.querySelector('#viewer');
const host = document.querySelector('#frame-host');
const back = document.querySelector('#back');
let tile;
let providerOrigin;
const status = document.querySelector('#status');
const firefoxLauncher = (navigator.userAgentData?.platform ?? navigator.platform).startsWith('Win');
const youtubeButton = document.querySelector('#youtube-open');
if (firefoxLauncher) youtubeButton.title = 'Open YouTube in Firefox';
youtubeButton.onclick = () => {
  if (firefoxLauncher) location.href = 'hometv-youtube:home';
  else window.open('https://www.youtube.com/','_blank','noopener,noreferrer');
};
let frame = null;
let state = Object.freeze({ view: 'home', event: 'ready', url: '', frameCount: 0 });

// Only origin and path leave the lifecycle callback. Never store queries,
// fragments, credentials, provider console messages, or provider page contents.
function safeUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.origin + url.pathname : '';
  } catch {
    return '';
  }
}
function publish(event, message, rawUrl = '') {
  state = Object.freeze({
    view: frame ? tile.id : 'home',
    event,
    url: safeUrl(rawUrl),
    frameCount: frame ? 1 : 0,
  });
  status.textContent = message;
  window.dispatchEvent(new CustomEvent('hometv-status', { detail: state }));
}
Object.defineProperty(window, 'homeTVStatus', { get: () => state });

function closeProvider() {
  const closing = frame;
  frame = null;
  // Removing the element destroys its guest browsing context and playback.
  // The browser retains its persistent partition for the next explicit launch.
  if (closing) closing.remove();
  viewer.hidden = true;
  back.hidden = true;
  home.hidden = false;
  publish('closed', '');
  const replacement = document.getElementById(tile.id);
  if (visible(replacement)) replacement.focus();
  else focusPoster(providerOrigin);
}
function openProvider(selected,provider = selected.dataset.provider,target = selected.dataset.url) {
  if (frame) return;
  tile = selected;
  providerOrigin = getFocusToken(tile);
  const service = provider === 'availability' ? 'JustWatch Canada' : services[provider].label;
  const origin = new URL(target).origin;
  const candidate = document.createElement('controlledframe');
  if (typeof candidate.stop !== 'function') {
    publish('unavailable', 'Controlled Frame is unavailable. Launch the installed HomeTV IWA.');
    return;
  }
  candidate.id = 'provider-frame';
  candidate.setAttribute('partition', 'persist:hometv' + (provider === 'availability' ? 'availability' : services[provider].partition));
  if (provider !== 'availability') candidate.setAttribute('allow', 'encrypted-media ' + origin + '; autoplay ' + origin);
  candidate.setAttribute('aria-label', service + ' official website');
  candidate.tabIndex = 0;
  for (const type of ['loadstart', 'loadcommit', 'contentload', 'loadstop', 'loadabort']) {
    candidate.addEventListener(type, (event) => {
      if (frame !== candidate || event.isTopLevel === false) return;
      const url = safeUrl(event.url || state.url);
      const text = type === 'loadabort'
        ? service + ' could not load. Use HomeTV Back to return.'
        : type === 'loadstart' ? 'Loading ' + service + '...' : service + (url ? ' - ' + url : '');
      publish(type, text, url);
    });
  }
  candidate.addEventListener('permissionrequest', (event) => {
    // Playback uses encrypted-media/autoplay policy. A "media" request
    // concerns microphone/camera capture and must not be allowed for playback.
    if (event.request && typeof event.request.deny === 'function') event.request.deny();
    publish('permission-denied', service + ' requested an unsupported permission.');
  });
  candidate.addEventListener('newwindow', (event) => {
    event.preventDefault();
    if (event.window && typeof event.window.discard === 'function') event.window.discard();
    publish('popup-blocked', 'Additional ' + service + ' windows are not supported.');
  });
  frame = candidate;
  home.hidden = true;
  back.hidden = false;
  viewer.hidden = false;
  candidate.setAttribute('src', target);
  host.append(candidate);
  publish('opening', 'Loading ' + service + '...', target);
  back.focus();
}


const services = {
  netflix: {label: 'Netflix', partition: 'klaus', shortcut: 'Netflix My List', list: 'https://www.netflix.com/browse/my-list'},
  prime: {label: 'Prime Video', partition: 'prime', shortcut: 'Prime Watchlist', list: 'https://www.primevideo.com/mystuff/watchlist'},
  disney: {label: 'Disney+', partition: 'disney', shortcut: 'Disney+ · Open Watchlist in menu', list: 'https://www.disneyplus.com/en-ca/'}
};
function launchButton(row, id, provider, url, activate = openProvider) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.dataset.provider = provider;
  button.dataset.url = url;
  button.addEventListener('click', () => activate(button));
  row.append(button);
  return button;
}
for (const [id, service] of Object.entries(services)) {
  launchButton(document.querySelector('#lists'), 'list-' + id, id, service.list).textContent = service.shortcut;
}

const [curated,origins] = await Promise.all([fetch('/catalog.json').then(response => response.json()),loadOrigins()]);
const catalog = [...curated];
const byId = new Map(catalog.map(item => [item.imdbId,item]));
const curatedById = new Map(byId);
let subscriptionTitles = null;
let subscriptionById = new Map();
let catalogGeneration = 0;
const browsingTitles = () => subscriptionTitles ?? curated;
const forTitleId = id => subscriptionById.get(id) || byId.get(id)
  || {imdbId:id,name:'IMDb '+id,kind:'movie',rating:null,genres:0};
const feature = document.querySelector('#feature');
const featureRow = document.querySelector('#hero-actions');
const searchInput = document.querySelector('#search-input');
const results = document.querySelector('#results');
const nav = [...document.querySelectorAll('[data-view]')];
const reasons = [...document.querySelectorAll('[data-reason]')];
const genreButton = document.querySelector('#genre');
const sortButton = document.querySelector('#sort');
const reset = document.querySelector('#reset-filters');
const countLabel = document.querySelector('#result-count');
const nextPage = document.querySelector('#next-page');
const prevPage = document.querySelector('#prev-page');
const picker = document.querySelector('#filter-picker');
const pickerChoices = document.querySelector('#filter-options');
const originFilters = document.querySelector('#origin-filters');
const originChoices = document.querySelector('#origin-choices');
const originAll = document.querySelector('#origin-all');
const originKey = 'hometv.titleOrigins.v1';
let selectedOrigins = WESTERN_ORIGIN;
try {
  const saved = localStorage.getItem(originKey);
  if (saved !== null && /^\d+$/.test(saved) && Number(saved) <= ALL_ORIGINS) selectedOrigins = Number(saved);
} catch {}
const filtersOrigins = () => view !== 'saved' && view !== 'rejected';
const statusMessage = message => { document.querySelector('#share-status').textContent = message; };
const pref = setupPreferences({catalog, onChange: renderLibrary});
const defaultSort = view => view === 'search' ? 'relevance' : 'rating';
const viewFilters = new Map(nav.map(({dataset:{view}}) => [view,{genre:'all',sort:defaultSort(view)}]));
let view = 'home';
let reason = 'watched';
let searchGeneration = 0;
let offset = 0;
let debounce;
const pageSize = 36;
const shelfIds = {recommendations:'recommendation',movies:'movie',series:'series'};
const shelfOffset = {recommendations:0,movies:0,series:0};
let searchScope = 'subscriptions';
const scopeButtons = [...document.querySelectorAll('[data-search-scope]')];
const featureArt = document.querySelector('#feature-art');
const featureKey = 'hometv.featuredTitle.v1';
const featureOrder = ['tt4729430','tt0910970','tt11126994','tt2380307'];
const featureCopy = {
  tt4729430:'A postman and a toymaker bring a little warmth to a town frozen by old feuds.',
  tt0910970:'A small waste-collecting robot leaves Earth on an unexpected adventure.',
  tt11126994:'Two sisters find themselves on opposing sides as tensions rise between Piltover and Zaun.',
  tt2380307:'A young musician crosses into the Land of the Dead and uncovers his family’s story.',
};
const quickActions = [
  ['saved','save','Save','Saved','Add to My List','Remove from My List'],
  ['watched','watched','Watched','Watched','Already watched','Mark as unwatched'],
  ['hidden','hidden','Hide','Restore','Don’t show again','Show this title again'],
];
let featuredId;
let shownFeatureId;
let feedbackTimer;
try { featuredId = localStorage.getItem(featureKey); } catch {}
function resetBrowsePages() {
  for (const id of Object.keys(shelfOffset)) shelfOffset[id] = 0;
  offset = 0;
}

async function replaceSubscriptionTitles(snapshot) {
  const generation = ++catalogGeneration;
  let items = null;
  if (snapshot) {
    const missing = snapshot.titles.map(item => item.imdbId).filter(id => id && !byId.has(id));
    if (missing.length) {
      try {
        remember(await resolveIds(missing));
      } catch {
        // Availability remains usable while the bundled ratings index is unavailable.
      }
    }
    if (generation !== catalogGeneration) return;
    items = snapshot.titles.map(title => {
      const known = byId.get(title.imdbId);
      const pick = curatedById.get(title.imdbId);
      const direct = pick && title.providers.includes(pick.provider);
      return {
        ...title,
        name:known?.name ?? title.name,
        year:known?.year ?? title.year,
        genres:known?.genres ?? 0,
        rating:known?.rating ?? null,
        votes:known?.votes ?? 0,
        artwork:pick?.artwork,
        provider:direct ? pick.provider : undefined,
        url:direct ? pick.url : undefined,
      };
    });
  }
  subscriptionTitles = items;
  subscriptionById = new Map((items || []).filter(item => item.imdbId).map(item => [item.imdbId,item]));
  document.querySelector('#search-scope').hidden = !items;
  resetBrowsePages();
  renderLibrary();
}

function label(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden','true');
  const use = document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-' + name);
  svg.append(use);
  return svg;
}
function withIcon(button,symbol,text) {
  button.replaceChildren(icon(symbol),label('span',text));
}
function feedback(text) {
  const message = document.querySelector('#action-feedback');
  message.hidden = false;
  message.textContent = text;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { message.hidden = true; },2400);
}
const tileId = item => item.imdbId || 'watchmode-' + item.watchmodeId;
const providerFallback = {
  netflix: name => 'https://www.netflix.com/search?q=' + encodeURIComponent(name),
  prime: name => 'https://www.primevideo.com/search?phrase=' + encodeURIComponent(name),
  disney: () => services.disney.list,
};
let titleLookupPending = false;

async function openCatalogTitle(button,item,provider) {
  if (frame || titleLookupPending) return;
  titleLookupPending = true;
  button.setAttribute('aria-busy','true');
  try {
    let url;
    try {
      const lookup = lookupCatalogTitle(item.watchmodeId,provider);
      if (lookup) {
        feedback('Looking up ' + item.name + ' on ' + services[provider].label + '…');
        url = await lookup;
      }
    } catch {
      // An unavailable lookup still leaves the provider's own search or home page.
    }
    if (visible(button) && !frame && !titleInfo.open) openProvider(button,provider,url || providerFallback[provider](item.name));
  } finally {
    titleLookupPending = false;
    button.removeAttribute('aria-busy');
  }
}

function addTitleLaunch(row,id,item) {
  if (item.provider && item.url) {
    const caption = 'Open on ' + services[item.provider].label;
    return {button:launchButton(row,id,item.provider,item.url),caption,symbol:'play'};
  }
  const providers = item.providers || [];
  if (providers.length === 1) {
    const [provider] = providers;
    const caption = 'Open on ' + services[provider].label;
    const button = launchButton(row,id,provider,providerFallback[provider](item.name),
      trigger => openCatalogTitle(trigger,item,provider));
    return {button,caption,symbol:'play'};
  }
  if (providers.length > 1) {
    const caption = 'Choose streaming service';
    const button = launchButton(row,id,'','',trigger => {
      const options = providers.map(provider => ({value:provider,label:services[provider].label}));
      showPicker(caption,options,undefined,provider => openCatalogTitle(trigger,item,provider));
    });
    button.setAttribute('aria-haspopup','dialog');
    return {button,caption,symbol:'search'};
  }
  const url = 'https://www.justwatch.com/ca/search?q=' + encodeURIComponent(item.name);
  return {button:launchButton(row,id,'availability',url),caption:'Find streaming options',symbol:'search'};
}
const availableOn = item => item.providers?.map(provider => services[provider].label).join(', ');
function visible(element) { return Boolean(element?.getClientRects().length); }
function getFocusToken(element) {
  const poster = element?.closest('.poster');
  if (!poster) return null;
  const row = poster.closest('.shelf');
  return {
    row,
    id:poster.dataset.titleId,
    index:[...row.querySelectorAll('.poster')].indexOf(poster),
    control:element.dataset.quickAction ? '[data-quick-action="' + element.dataset.quickAction + '"]'
      : element.classList.contains('tile-menu') ? '.tile-menu'
      : element.classList.contains('tile-info') ? '.tile-info' : '.card',
  };
}
function focusPoster(token, skipIfFocused = false) {
  if (skipIfFocused && document.activeElement !== document.body) return;
  if (token && visible(token.row)) {
    const posters = [...token.row.querySelectorAll('.poster')];
    const exact = posters.find(poster => poster.dataset.titleId === token.id);
    const fallback = posters[Math.min(token.index,posters.length - 1)];
    const primary = exact?.querySelector('.card');
    const preferred = exact?.querySelector(token.control);
    if (preferred && !visible(preferred)) primary?.focus();
    const control = visible(preferred) ? preferred : primary || fallback?.querySelector('.card');
    if (control) { control.focus(); return; }
  }
  (view === 'search' ? searchInput : genreButton).focus();
}
function isUnwatchedAndVisible(item) {
  return !pref.isHidden(item.imdbId) && !pref.isWatched(item.imdbId);
}

function addOptions(holder,item,tile = false) {
  const more = label('button','',tile ? 'tile-menu' : 'control soft more');
  if (tile) more.append(icon('more'));
  else withIcon(more,'more','Actions');
  more.setAttribute('aria-label','Actions for ' + item.name);
  more.setAttribute('aria-haspopup','dialog');
  more.onclick = () => {
    const origin = getFocusToken(more);
    pref.showActions(item,more,() => {
      if (origin) focusPoster(origin);
      else ((feature.hidden ? null : featureRow.querySelector('.more')) || genreButton).focus();
    },tile && isUnwatchedAndVisible(item) ? () => chooseFeature(item) : null);
  };
  holder.append(more);
}

const titleInfo = document.querySelector('#title-info');
const titleInfoArt = document.querySelector('#title-info-art');
const titleInfoBack = document.querySelector('#title-info-back');
const titleInfoPlay = document.querySelector('#title-info-play');
const titleInfoTrailer = document.querySelector('#title-info-trailer');
const titleInfoFirefox = document.querySelector('#title-info-firefox');
const titleInfoFacts = document.querySelector('#title-info-facts');
const titleInfoStatus = document.querySelector('#title-info-status');
let titleInfoOrigin;
let titleInfoRequest;

function renderTitleDetails(item,details) {
  const isSeries = item.kind === 'tv';
  const count = (amount,unit) => Number.isSafeInteger(amount) && amount > 0
    ? amount + ' ' + unit + (amount === 1 ? '' : 's') : '';
  const date = details?.released && new Date(details.released);
  const prettyDate = date && Number.isFinite(date.valueOf())
    ? new Intl.DateTimeFormat(undefined,{dateStyle:'long',timeZone:'UTC'}).format(date) : '';
  const list = value => Array.isArray(value) ? value.join(', ') : '';
  const score = item.rating ?? details?.rating;
  document.querySelector('#title-info-meta').textContent = [
    details?.period || item.year,isSeries ? 'Series' : 'Film',details?.runtime,
    count(details?.seasons,'season'),
    Number.isFinite(score) ? 'IMDb ' + score.toFixed(1) + '/10' : '',
  ].filter(Boolean).join(' · ');
  document.querySelector('#title-info-genres').textContent =
    (details?.genres?.length ? list(details.genres) : GENRES.filter(genre => matchesGenre(item,genre)).join(' · '));
  document.querySelector('#title-info-summary').textContent = details?.summary || featureCopy[item.imdbId] || '';
  const facts = [
    ['Cast',list(details?.cast)],['Directors',list(details?.directors)],['Writers',list(details?.writers)],
    [isSeries ? 'First released' : 'Released',prettyDate],['Country of origin',details?.country],
    ['Episodes',count(details?.episodes,'episode')],['Status',details?.status],
    ['IMDb votes',item.votes > 0 ? item.votes.toLocaleString() : ''],['Awards',details?.awards],
  ];
  titleInfoFacts.replaceChildren(...facts.filter(([,value]) => value).map(([name,value]) => {
    const fact = label('div','','title-fact');
    fact.append(label('dt',name),label('dd',value));
    return fact;
  }));
  const video = /^[A-Za-z0-9_-]{11}$/.test(details?.trailer || '') ? details.trailer : '';
  titleInfoTrailer.hidden = !video;
  if (titleInfoTrailer.hidden) titleInfoTrailer.removeAttribute('href');
  else titleInfoTrailer.href = 'https://www.youtube.com/watch?v=' + video;
  titleInfoFirefox.hidden = !firefoxLauncher || !video;
  titleInfoFirefox.onclick = titleInfoFirefox.hidden ? null : () => { location.href = 'hometv-youtube:watch/' + video; };
}

function showTitleInfo(item,trigger) {
  titleInfoRequest?.abort();
  const request = titleInfoRequest = new AbortController();
  titleInfoOrigin = getFocusToken(trigger);
  document.querySelector('#title-info-heading').textContent = item.name;
  renderTitleDetails(item,null);
  const servicesText = availableOn(item) || services[item.provider]?.label;
  document.querySelector('#title-info-services').textContent = servicesText ? 'Available on ' + servicesText : '';
  titleInfoPlay.onclick = () => {
    const {row,id} = titleInfoOrigin;
    const poster = [...row.querySelectorAll('.poster')].find(card => card.dataset.titleId === id);
    titleInfo.close();
    poster?.querySelector('.card')?.click();
  };
  if (item.artwork) {
    const image = label('img','');
    image.src = item.artwork;
    image.alt = '';
    titleInfoArt.replaceChildren(image);
  } else {
    titleInfoArt.replaceChildren(titleCover(item));
  }
  titleInfo.showModal();
  titleInfo.scrollTop = 0;
  titleInfoBack.focus();
  titleInfoStatus.textContent = item.imdbId ? 'Loading title details…' : 'Additional details are unavailable for this title.';
  if (!item.imdbId) return;
  loadTitleDetails(item,request.signal).then(details => {
    if (!titleInfo.open || titleInfoRequest !== request || request.signal.aborted) return;
    renderTitleDetails(item,details);
    titleInfoStatus.textContent = details ? 'Additional metadata by Cinemeta' : 'Additional details are unavailable for this title.';
  }).catch(() => {
    if (titleInfo.open && titleInfoRequest === request && !request.signal.aborted) {
      titleInfoStatus.textContent = 'Additional details couldn’t load.';
    }
  });
}

titleInfoBack.onclick = () => titleInfo.close();
titleInfo.addEventListener('keydown',event => {
  if (isBack(event)) {
    event.preventDefault();
    titleInfo.close();
    return;
  }
  moveFocus(splitRows([...titleInfo.querySelectorAll('.title-info-controls > *')].filter(visible)),event);
});
titleInfo.addEventListener('close',() => {
  if (titleInfo.open) return;
  titleInfoRequest?.abort();
  titleInfoArt.replaceChildren();
  if (!frame && !picker.open) focusPoster(titleInfoOrigin);
  titleInfoOrigin = undefined;
});

function addCard(row,item,shelfId = row.id) {
  const holder = label('div','','poster tile');
  const id = tileId(item);
  holder.dataset.titleId = id;
  if (item.imdbId) holder.dataset.imdbId = item.imdbId;
  row.append(holder);
  const media = label('div','','tile-media');
  holder.append(media);
  if (item.artwork) {
    const image = label('img','','tile-photo');
    image.src = item.artwork;
    image.alt = '';
    image.loading = 'lazy';
    media.append(image);
  } else media.append(titleCover(item));
  const overlay = label('span','','tile-title-overlay');
  overlay.setAttribute('aria-hidden','true');
  media.append(overlay);
  const actionGrid = label('div','','tile-action-grid');
  const primary = label('div','','tile-primary');
  actionGrid.append(primary);
  media.append(actionGrid);
  const {button:b,caption:destination} = addTitleLaunch(primary,
    shelfId === 'movies' || shelfId === 'series' ? id : shelfId + '-' + id,item);
  b.className = 'card tile-open';
  const play = label('span','','tile-play');
  play.setAttribute('aria-hidden','true');
  withIcon(play,'play','Play');
  const serviceCaption = services[b.dataset.provider]?.label || 'Streaming options';
  b.append(play,label('small',serviceCaption,'tile-destination'));
  b.setAttribute('aria-label',[item.name,item.year,'Play',destination].filter(Boolean).join(', '));
  const info = label('button','','tile-info');
  info.type = 'button';
  info.setAttribute('aria-haspopup','dialog');
  info.setAttribute('aria-label','Info for ' + item.name);
  withIcon(info,'info','Info');
  info.onclick = () => showTitleInfo(item,info);
  primary.append(info);
  const halo = label('span','','tile-glow');
  halo.setAttribute('aria-hidden','true');
  media.append(halo);
  if (item.imdbId) addQuickActions(actionGrid,item);
  const caption = label('span','','caption');
  caption.append(label('b',item.name));
  if (item.rating != null) {
    const score = label('span','','score');
    score.append(icon('star'),label('span',item.rating.toFixed(1)));
    caption.append(score);
  }
  overlay.append(...[...caption.children].map(element => element.cloneNode(true)));
  const details = [item.year,item.kind === 'tv' ? 'Series' : 'Film',availableOn(item) || services[item.provider]?.label];
  if (view !== 'rejected' && pref.isWatched(item.imdbId)) details.push('Watched');
  if (view === 'rejected' && pref.isWatched(item.imdbId) && pref.isHidden(item.imdbId)) {
    details.push(reason === 'watched' ? 'Also hidden' : 'Also watched');
  }
  if (pref.isSaved(item.imdbId)) details.push('Saved');
  holder.append(caption,label('small',details.filter(Boolean).join(' · '),'tile-meta'));
  addOptions(holder,item,true);
}
function addQuickActions(media,item) {
  const tray = label('div','','quick-actions');
  tray.setAttribute('role','group');
  tray.setAttribute('aria-label','Actions for ' + item.name);
  for (const [key,symbol,caption,selected,enable,disable] of quickActions) {
    const active = (key === 'saved' ? pref.isSaved : key === 'watched' ? pref.isWatched : pref.isHidden)(item.imdbId);
    const button = label('button','','quick-action');
    withIcon(button,symbol,active ? selected : caption);
    button.dataset.quickAction = key;
    button.setAttribute('aria-pressed',String(active));
    button.setAttribute('aria-label',active ? disable : enable);
    button.title = active ? disable : enable;
    button.onclick = async () => {
      if (button.hasAttribute('aria-busy')) return;
      button.setAttribute('aria-busy','true');
      try {
        const enabled = await pref.toggleFlag(key,item.imdbId);
        const message = key === 'saved' ? (enabled ? ' added to My List' : ' removed from My List')
          : key === 'watched' ? (enabled ? ' marked as watched' : ' marked as unwatched')
            : (enabled ? ' hidden' : ' restored');
        feedback(enabled === null ? 'HomeTV could not save this change.' : item.name + message);
      } finally {
        button.removeAttribute('aria-busy');
      }
    };
    tray.append(button);
  }
  media.append(tray);
}
function normalizeSearch(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function remember(items) {
  for (const item of items) {
    if (byId.has(item.imdbId)) continue;
    catalog.push(item);
    byId.set(item.imdbId,item);
  }
}
function matching(items) {
  const {genre,sort} = viewFilters.get(view);
  const originMask = filtersOrigins() ? selectedOrigins : ALL_ORIGINS;
  return sortTitles(items.filter(item => matchesGenre(item,genre)
    && matchesOrigin(origins,item.imdbId,originMask)),sort);
}
function renderRow(id,items,message) {
  const row = document.getElementById(id);
  row.replaceChildren();
  if (document.documentElement.dataset.layout === 'shelves') {
    const groups = new Map();
    const selectedGenre = viewFilters.get(view).genre;
    for (const item of items) {
      const genre = selectedGenre === 'all' ? (GENRES.find(value => matchesGenre(item,value)) || 'Other') : selectedGenre;
      let strip = groups.get(genre);
      if (!strip) {
        const shelf = label('section','','genre-shelf');
        const heading = label('h3',genre);
        heading.id = id + '-shelf-' + groups.size;
        shelf.setAttribute('aria-labelledby',heading.id);
        strip = label('div','','genre-strip');
        shelf.append(heading,strip);
        row.append(shelf);
        groups.set(genre,strip);
      }
      addCard(strip,item,id);
    }
  } else {
    for (const item of items) addCard(row,item);
  }
  if (!items.length && message) row.append(label('p',message));
}
function rangeText(start,size,total) {
  return (start+1).toLocaleString() + '–' + (start+size).toLocaleString() + ' of ' + total.toLocaleString();
}
function clampOffset(start,total) {
  return Math.min(start,Math.max(0,Math.floor((total - 1) / pageSize) * pageSize));
}
function renderBrowseRow(id,items,message) {
  const prefix = shelfIds[id];
  const pagers = document.getElementById(prefix + '-pages');
  const start = shelfOffset[id] = clampOffset(shelfOffset[id],items.length);
  const page = items.slice(start,start+pageSize);
  renderRow(id,page,message);
  pagers.hidden = !items.length;
  document.getElementById(prefix + '-prev').hidden = !start;
  document.getElementById(prefix + '-next').hidden = start+page.length >= items.length;
  document.getElementById(prefix + '-count').textContent = items.length ? rangeText(start,page.length,items.length) : '';
}
for (const [id,prefix] of Object.entries(shelfIds)) {
  for (const [step,button] of [[-pageSize,'prev'],[pageSize,'next']]) {
    document.getElementById(prefix + '-' + button).onclick = () => {
      shelfOffset[id] = Math.max(0,shelfOffset[id] + step);
      renderLibrary();
      document.querySelector('#' + id + ' .card')?.focus();
    };
  }
}

function featureChoices() {
  const items = browsingTitles();
  const chosen = items.find(item => tileId(item) === featuredId) || byId.get(featuredId);
  const candidates = [];
  const add = item => {
    if (item && isUnwatchedAndVisible(item) && matchesOrigin(origins,item.imdbId,selectedOrigins)
      && !candidates.some(other => tileId(other) === tileId(item))) candidates.push(item);
  };
  for (const id of featureOrder) add(subscriptionTitles ? subscriptionById.get(id) : curatedById.get(id));
  for (const item of curated) {
    if (item.artwork) add(subscriptionTitles ? subscriptionById.get(item.imdbId) : item);
  }
  // Titles explicitly featured from the full IMDb search can be outside the subscribed catalog.
  if (chosen) {
    add(subscriptionTitles && chosen.imdbId && !subscriptionById.has(chosen.imdbId)
      ? {...chosen,provider:undefined,url:undefined} : chosen);
  }
  for (const item of items) {
    if (candidates.length >= 12) break;
    add(item);
  }
  return candidates;
}
function showFeature() {
  if (view !== 'home' || document.documentElement.dataset.layout === 'wall') { feature.hidden = true; return; }
  const options = featureChoices();
  const item = options.find(option => tileId(option) === featuredId) || options[0];
  feature.hidden = !item;
  if (!item) { shownFeatureId = undefined;return; }
  const id = tileId(item);
  const banner = id === 'tt4729430' ? '/klaus-hero.webp' : null;
  const artwork = banner || item.artwork;
  const title = document.querySelector('#feature-title-heading');
  title.textContent = item.name;
  title.classList.toggle('long-title',item.name.length > 12);
  document.querySelector('#feature-art-label b').textContent = artwork ? 'Featured illustration' : 'Featured title';
  const meta = document.querySelector('#feature-meta');
  const rating = item.rating == null ? '' : '★ ' + item.rating.toFixed(1);
  meta.textContent = [item.year,item.kind === 'tv' ? 'Series' : 'Film',availableOn(item) || services[item.provider]?.label,rating].filter(Boolean).join('   ·   ');
  const description = featureCopy[id] || GENRES.filter(genre => matchesGenre(item,genre)).join(' · ');
  const summary = document.querySelector('#summary');
  summary.textContent = description;
  summary.hidden = !description;
  feature.dataset.composition = banner ? 'wide' : 'cover';
  feature.style.setProperty('--feature-image',artwork ? 'url("' + artwork + '")' : 'none');
  if (shownFeatureId !== id) {
    if (artwork) {
      const image = label('img','','feature-photo');
      image.src = artwork;
      image.alt = '';
      featureArt.replaceChildren(image);
    } else featureArt.replaceChildren(titleCover(item));
    shownFeatureId = id;
  }
  featureRow.replaceChildren();
  const {button:play,caption,symbol} = addTitleLaunch(featureRow,'feature-title',item);
  play.className = 'control primary';
  withIcon(play,symbol,caption);
  if (item.imdbId) addOptions(featureRow,item);
  const index = options.findIndex(option => tileId(option) === id);
  document.querySelector('#feature-position').textContent = (index+1) + ' / ' + options.length;
  document.querySelector('.feature-paging').hidden = options.length < 2;
}
function saveFeature(item) {
  featuredId = tileId(item);
  try { localStorage.setItem(featureKey,featuredId); } catch {}
}
function chooseFeature(item) {
  if (!isUnwatchedAndVisible(item)) return;
  saveFeature(item);
  setView('home');
  document.querySelector('#feature-title')?.focus();
  feedback(item.name + ' is featured');
}
function advanceFeature(step) {
  const options = featureChoices();
  if (!options.length) return;
  const index = options.findIndex(item => tileId(item) === shownFeatureId);
  saveFeature(options[(index+step+options.length) % options.length]);
  showFeature();
}
document.querySelector('#feature-prev').onclick = () => advanceFeature(-1);
document.querySelector('#feature-next').onclick = () => advanceFeature(1);

async function renderResults() {
  const run = ++searchGeneration;
  const raw = searchInput.value.trim();
  const query = normalizeSearch(raw);
  const service = Object.entries(services).find(([id,svc]) => query && (normalizeSearch(svc.label) === query || id === query));
  const selectedCatalog = subscriptionTitles && searchScope === 'subscriptions';
  const local = selectedCatalog || !query || Boolean(service);
  countLabel.textContent = local ? '' : 'Searching the IMDb index…';
  try {
    let hits, total;
    if (local) {
      const source = selectedCatalog || service ? browsingTitles() : curated;
      const matches = matching(source.filter(item => !pref.isHidden(item.imdbId)
        && (service ? (item.providers || [item.provider]).includes(service[0])
          : !query || normalizeSearch(item.name).includes(query))));
      if (query && !service && viewFilters.get('search').sort === 'relevance') {
        const rank = item => {
          const name = normalizeSearch(item.name);
          return name === query ? 0 : name.startsWith(query) ? 1 : 2;
        };
        matches.sort((a,b) => rank(a) - rank(b) || b.votes - a.votes);
      }
      total = matches.length;
      offset = clampOffset(offset,total);
      hits = matches.slice(offset,offset+pageSize);
    } else {
      const page = await searchIndex(raw,offset,pref.hiddenIds(),{...viewFilters.get('search'),origins:selectedOrigins});
      if (run !== searchGeneration || view !== 'search') return;
      if (!page.items.length && offset > 0) {
        offset = clampOffset(offset,page.total);
        return renderResults();
      }
      remember(page.items);
      hits = page.items.map(item => forTitleId(item.imdbId));
      total = page.total;
    }
    const active = document.activeElement;
    const origin = results.contains(active) ? getFocusToken(active) : null;
    renderRow('results',hits);
    countLabel.textContent = !total ? 'No matching movies or series.' :
      rangeText(offset,hits.length,total) + (service ? ' on ' + service[1].label : ' matching titles');
    prevPage.hidden = offset === 0;
    nextPage.hidden = offset + hits.length >= total;
    if (origin) focusPoster(origin,true);
    if ([prevPage,nextPage].includes(active) && !visible(active)) (results.querySelector('.card') || searchInput).focus();
  } catch {
    if (run !== searchGeneration) return;
    results.replaceChildren();
    nextPage.hidden = prevPage.hidden = true;
    countLabel.textContent = 'The title index could not be opened. Press OK in Search to retry.';
    if (document.activeElement === document.body) searchInput.focus();
  }
}
async function changePage(delta,trigger) {
  offset = Math.max(0,offset+delta);
  const pending = renderResults();
  const generation = searchGeneration;
  await pending;
  if (generation === searchGeneration && document.activeElement === trigger) {
    (results.querySelector('.card') || searchInput).focus();
  }
}
prevPage.onclick = () => changePage(-pageSize,prevPage);
nextPage.onclick = () => changePage(pageSize,nextPage);
for (const button of scopeButtons) button.onclick = () => {
  searchScope = button.dataset.searchScope;
  for (const choice of scopeButtons) choice.setAttribute('aria-pressed',String(choice === button));
  applyFilters();
};

function renderLibrary() {
  const active = document.activeElement;
  const origin = getFocusToken(active);
  const genre = viewFilters.get(view).genre;
  if (view === 'search') {
    // Keep a focused result or its neighbor available while the worker refreshes.
    for (const poster of results.querySelectorAll('.poster')) {
      if (pref.isHidden(poster.dataset.imdbId)) poster.remove();
    }
    if (origin && document.activeElement === document.body) focusPoster(origin,true);
    renderResults();
    return;
  }
  const eligible = matching(browsingTitles().filter(item => isUnwatchedAndVisible(item)
    && (view !== 'home' || !pref.isSaved(item.imdbId))));
  showFeature();
  for (const [id,kind] of [['recommendations',null],['movies','movie'],['series','tv']]) {
    if ((view === 'home' ? 'recommendations' : view) !== id) continue;
    const items = kind ? eligible.filter(item => item.kind === kind) : eligible;
    const empty = selectedOrigins === ALL_ORIGINS
      ? (genre === 'all' ? 'No titles available here.' : 'No titles in this genre. Try All genres.')
      : 'No matching titles. Try changing the genre or title origins.';
    renderBrowseRow(id,items,empty);
  }
  if (view === 'saved') {
    const items = pref.savedIds().filter(id => !pref.isHidden(id)).map(forTitleId);
    renderRow('saved',matching(items),genre === 'all' ? 'Use Actions on a title to add it to My List.' : 'No saved titles in this genre. Try All genres.');
  }
  if (view === 'rejected') {
    const items = pref.trackedIds().filter(id => reason === 'watched' ? pref.isWatched(id) : pref.isHidden(id)).map(forTitleId);
    renderRow('rejected',matching(items),genre === 'all' ? 'No titles marked with this reason.' : 'No rejected titles in this genre. Try All genres.');
  }
  if (origin) focusPoster(origin,true);
  else if (active?.id === 'feature-title' || active?.closest('#hero-actions')) {
    const replacement = document.getElementById(active.id) || featureRow.querySelector('.more');
    (visible(replacement) ? replacement : genreButton).focus();
  }
}
function setView(next) {
  view = next;
  resetBrowsePages();
  ++searchGeneration;
  clearTimeout(debounce);
  const chosen = nav.find(button => button.dataset.view === view);
  document.querySelector('#view-heading').textContent = view === 'home' ? 'Explore the library' : chosen.textContent;
  for (const button of nav) {
    if (button === chosen) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  const shown = {
    'recommendation-section':view === 'home',
    'movie-section':view === 'movies',
    'series-section':view === 'series',
    'saved-panel':view === 'saved',
    'rejected-panel':view === 'rejected',
    'rejection-reasons':view === 'rejected',
    'search-panel':view === 'search',
    'search-results':view === 'search',
    'provider-lists':view === 'home' || view === 'saved',
  };
  for (const [id,isShown] of Object.entries(shown)) document.getElementById(id).hidden = !isShown;
  document.querySelector('#movie-heading').hidden = view === 'movies';
  document.querySelector('#series-heading').hidden = view === 'series';
  if (view === 'search') feature.hidden = true;
  updateFilterButtons();
  renderLibrary();
  home.scrollTop = 0;
  (view === 'search' ? searchInput : chosen).focus({preventScroll:true});
}
for (const button of nav) button.onclick = () => setView(button.dataset.view);
document.querySelector('#home-brand').onclick = () => setView('home');
for (const button of reasons) button.onclick = () => {
  reason = button.dataset.reason;
  for (const other of reasons) other.setAttribute('aria-pressed',String(other === button));
  renderLibrary();
};
searchInput.oninput = () => {
  ++searchGeneration;
  clearTimeout(debounce);
  offset = 0;
  results.replaceChildren();
  nextPage.hidden = prevPage.hidden = true;
  countLabel.textContent = 'Searching…';
  debounce = setTimeout(renderResults,180);
};
const genreOptions = [{value:'all',label:'All genres'}, ...GENRES.map(genre => ({value:genre,label:genre}))];
const sorts = () => view === 'search' ? [{value:'relevance',label:'Best match'},...SORTS] : SORTS;
function updateFilterButtons() {
  const {genre,sort} = viewFilters.get(view);
  const genreLabel = genreOptions.find(option => option.value === genre).label;
  const sortLabel = sorts().find(option => option.value === sort).label;
  withIcon(genreButton,'filter',genreLabel);
  withIcon(sortButton,'sort',sortLabel);
  for (const button of [genreButton,sortButton]) {
    const chevron = icon('down');
    chevron.classList.add('chevron');
    button.append(chevron);
  }
  genreButton.setAttribute('aria-label','Genre: ' + genreLabel);
  sortButton.setAttribute('aria-label','Sort: ' + sortLabel);
  reset.hidden = genre === 'all' && sort === defaultSort(view)
    && (!filtersOrigins() || selectedOrigins === WESTERN_ORIGIN);
}
function updateOriginChoices() {
  for (const input of originChoices.querySelectorAll('input')) input.checked = Boolean(selectedOrigins & Number(input.value));
  originAll.textContent = selectedOrigins === ALL_ORIGINS ? 'Western only' : 'Select all origins';
}
function selectOrigins(mask) {
  selectedOrigins = mask;
  try { localStorage.setItem(originKey,String(mask)); } catch {}
  updateOriginChoices();
  applyFilters();
}
for (const [index,name] of ORIGIN_REGIONS.entries()) {
  const option = label('label','');
  const input = document.createElement('input');
  input.type = 'checkbox';
  const bit = 1 << index;
  input.value = bit;
  input.disabled = !origins;
  input.onchange = () => selectOrigins(input.checked ? selectedOrigins | bit : selectedOrigins & ~bit);
  option.append(input,name);
  originChoices.append(option);
}
originAll.disabled = !origins;
if (!origins) document.querySelector('#origin-note').textContent = 'Origin data is unavailable. All origins are shown.';
originAll.onclick = () => selectOrigins(selectedOrigins === ALL_ORIGINS ? WESTERN_ORIGIN : ALL_ORIGINS);
updateOriginChoices();
function applyFilters() {
  resetBrowsePages();
  if (view === 'search') {
    clearTimeout(debounce);
    results.replaceChildren();
    nextPage.hidden = prevPage.hidden = true;
  }
  updateFilterButtons();
  renderLibrary();
}
reset.onclick = () => {
  viewFilters.set(view,{genre:'all',sort:defaultSort(view)});
  if (filtersOrigins()) selectOrigins(WESTERN_ORIGIN);
  else applyFilters();
  genreButton.focus();
};
function showPicker(heading,options,selected,choose,field) {
  document.querySelector('#filter-heading').textContent = heading;
  picker.dataset.field = field || '';
  originFilters.hidden = field !== 'genre' || !filtersOrigins();
  pickerChoices.replaceChildren();
  for (const {value,label:caption} of options) {
    const option = label('button',caption,'pref-row');
    if (selected !== undefined) option.setAttribute('aria-pressed',String(selected === value));
    option.onclick = () => {
      picker.close();
      choose(value);
    };
    pickerChoices.append(option);
  }
  picker.showModal();
  (pickerChoices.querySelector('[aria-pressed="true"]') || pickerChoices.firstElementChild).focus();
}
function openPicker(heading,field,options) {
  const filters = viewFilters.get(view);
  showPicker(heading,options,filters[field],value => {
    filters[field] = value;
    applyFilters();
  },field);
}
genreButton.onclick = () => openPicker('Genre','genre',genreOptions);
sortButton.onclick = () => openPicker('Sort by','sort',sorts());
picker.addEventListener('keydown',event => {
  if (isBack(event)) {
    event.preventDefault();
    picker.close();
    return;
  }
  if (event.key === 'Enter' && event.target.matches('#origin-choices input')) {
    event.preventDefault();
    event.target.click();
    return;
  }
  const controls = originFilters.hidden ? [] : [...originChoices.querySelectorAll('input'),originAll]
    .filter(control => !control.disabled && visible(control));
  moveFocus([...splitRows(controls),...splitRows([...pickerChoices.children]),[picker.querySelector('.pref-close')]],event);
});

setupSharing({catalog,pref,resolveIds,remember,onMessage:statusMessage});
let hydrating = false;
const unresolvedIds = new Set();
async function hydratePreferences() {
  if (hydrating) return;
  const missing = pref.trackedIds().filter(id => !byId.has(id) && !unresolvedIds.has(id));
  if (!missing.length) return;
  hydrating = true;
  try {
    remember(await resolveIds(missing));
    for (const id of missing) if (!byId.has(id)) unresolvedIds.add(id);
    if (view === 'saved' || view === 'rejected') renderLibrary();
  } catch {
    statusMessage('Saved titles will be available when the movie index loads.');
    return;
  } finally {
    hydrating = false;
  }
  hydratePreferences();
}
window.addEventListener('hometv-preferences',hydratePreferences);
window.addEventListener('storage',hydratePreferences);
hydratePreferences();
const titleSync = setupAutoSync(pref);
document.querySelector('#scope').textContent = 'IMDb ratings as of ' + curated[0].asOf;

function isBack(event) {
  return ['Escape','BrowserBack','GoBack'].includes(event.key) || (event.altKey && event.key === 'ArrowLeft');
}
function splitRows(elements) {
  const bands = [];
  for (const element of elements) {
    const {top,left} = element.getBoundingClientRect();
    const band = bands.find(row => Math.abs(row.top-top) <= 12);
    if (band) band.elements.push({left,element});
    else bands.push({top,elements:[{left,element}]});
  }
  return bands.sort((a,b) => a.top-b.top)
    .map(row => row.elements.sort((a,b) => a.left-b.left).map(entry => entry.element));
}
function navigationRows() {
  return [...home.querySelectorAll('.row')].filter(visible).flatMap(row => {
    if (!row.classList.contains('shelf')) return splitRows([...row.querySelectorAll('button,input')].filter(element => visible(element) && !element.disabled));
    return splitRows([...row.querySelectorAll('.poster')]).map(posters => posters.map(poster => poster.querySelector('.card')));
  });
}
function moveFocus(rows,event,active = document.activeElement) {
  const y = rows.findIndex(row => row.includes(active));
  if (y < 0) return;
  const x = rows[y].indexOf(active);
  const direction = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[event.key];
  if (!direction) return;
  event.preventDefault();
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    rows[y][x+direction]?.focus();
    return;
  }
  const candidates = rows[y+direction];
  if (!candidates?.length) return;
  const center = element => {
    const rect = element.getBoundingClientRect();
    return rect.x + rect.width / 2;
  };
  const from = center(active);
  candidates.reduce((best,button) => Math.abs(center(button)-from) < Math.abs(center(best)-from) ? button : best).focus();
}
const finePointer = matchMedia('(pointer:fine) and (hover:hover)');
home.addEventListener('pointermove',event => {
  const media = event.target.closest('.tile-media');
  if (!media || !finePointer.matches || event.pointerType === 'touch') return;
  const tile = media.closest('.tile');
  const box = media.getBoundingClientRect();
  const x = Math.max(0,Math.min(1,(event.clientX-box.left)/box.width));
  const y = Math.max(0,Math.min(1,(event.clientY-box.top)/box.height));
  tile.dataset.pointer = 'true';
  tile.style.setProperty('--mx',(100*x).toFixed(1) + '%');
  tile.style.setProperty('--my',(100*y).toFixed(1) + '%');
  tile.style.setProperty('--rx',(3.8*(.5-y)).toFixed(2) + 'deg');
  tile.style.setProperty('--ry',(4.6*(x-.5)).toFixed(2) + 'deg');
});
home.addEventListener('pointerout',event => {
  const media = event.target.closest('.tile-media');
  if (media && !media.contains(event.relatedTarget)) delete media.closest('.tile').dataset.pointer;
});
back.addEventListener('click',closeProvider);
document.addEventListener('keydown',event => {
  if (event.defaultPrevented || event.target.closest?.('dialog')) return;
  if (frame) {
    if (isBack(event)) {
      event.preventDefault();
      closeProvider();
    } else if (event.key === 'ArrowDown' && document.activeElement === back) {
      event.preventDefault();
      frame.focus();
    }
    return;
  }
  const active = document.activeElement;
  const holder = active?.closest('.tile');
  const card = holder?.querySelector('.card');
  const info = holder?.querySelector('.tile-info');
  const menu = holder?.querySelector('.tile-menu');
  if (holder && event.key === 'ContextMenu') {
    event.preventDefault();
    menu.click();
    return;
  }
  if (holder && isBack(event) && active !== card) {
    event.preventDefault();
    card.focus();
    return;
  }
  if (isBack(event) && view !== 'home') {
    event.preventDefault();
    setView('home');
    return;
  }
  if (document.activeElement === searchInput) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const first = results.querySelector('.card');
      if (first) first.focus();
      else { clearTimeout(debounce); renderResults(); }
      return;
    }
  }
  if (holder && active === card && event.key === 'ArrowDown') {
    event.preventDefault();
    (holder.querySelector('[data-quick-action]') || menu).focus();
    return;
  }
  if (active === card && event.key === 'ArrowRight') {
    event.preventDefault();
    info.focus();
    return;
  }
  if (active === info && event.key.startsWith('Arrow')) {
    event.preventDefault();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') card.focus();
    if (event.key === 'ArrowRight') moveFocus(navigationRows(),event,card);
    if (event.key === 'ArrowDown') (holder.querySelector('[data-quick-action="hidden"]') || menu).focus();
    return;
  }
  if (holder && active !== card && event.key.startsWith('Arrow')) {
    event.preventDefault();
    if (event.key === 'ArrowUp') { card.focus();return; }
    if (event.key === 'ArrowDown') { moveFocus(navigationRows(),event,card);return; }
    const buttons = [...holder.querySelectorAll('[data-quick-action]'),menu];
    const next = buttons.indexOf(active) + (event.key === 'ArrowLeft' ? -1 : 1);
    buttons[next]?.focus();
    return;
  }
  if (event.key.startsWith('Arrow')) moveFocus(navigationRows(),event);
});
setView('home');
setupDriveSync(titleSync,setupProviderCatalog(replaceSubscriptionTitles));
const storedFeature = featuredId;
if (/^tt\d+$/.test(storedFeature || '') && !byId.has(storedFeature)) {
  resolveIds([storedFeature]).then(items => {
    remember(items);
    if (featuredId === storedFeature && view === 'home' && items.length) renderLibrary();
  }).catch(() => {});
}
