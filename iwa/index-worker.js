import {GENRES, descendingKnown, compareText} from './discovery.js';
import {ALL_ORIGINS,loadOrigins,matchesOrigin} from './regions.js';
// The IWA serves the compressed index as a bundle resource without content encoding.
const dataURL = new URL('./movie-index.json.gz', import.meta.url);
const blockBits = 13;
const blockSize = 1 << blockBits;
const blockMask = blockSize - 1;
const pageSize = 36;
let ready;
let lastSearch;

function normalize(text) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/['’·‐‑–-]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function newBlock() {
  return {
    ids: new Uint32Array(blockSize),
    idLengths: new Uint8Array(blockSize),
    years: new Uint16Array(blockSize),
    kinds: new Uint8Array(blockSize),
    ratings: new Uint8Array(blockSize),
    votes: new Uint32Array(blockSize),
    genres: new Uint32Array(blockSize),
    names: [], keys: [], alternateKeys: [],
  };
}

async function loadIndex() {
  const response = await fetch(dataURL);
  if (!response.ok || !response.body) throw new Error('HomeTV could not open the title index.');
  const text = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
  const blocks = [];
  let size = 0;
  let partial = '';
  for await (const chunk of text) {
    const lines = (partial + chunk).split('\n');
    partial = lines.pop();
    for (const line of lines) if (line) append(line);
  }
  if (partial.trim()) append(partial);
  if (size === 0) throw new Error('The HomeTV title index is empty.');
  return {blocks, size};

  function append(line) {
    const [id,name,original,year,kind,rating,votes,genres = 0] = JSON.parse(line);
    const pos = size & blockMask;
    if (!pos) blocks.push(newBlock());
    const block = blocks[blocks.length - 1];
    block.ids[pos] = Number(id.slice(2));
    block.idLengths[pos] = id.length - 2;
    block.names.push(name);
    const key = normalize(name);
    block.keys.push(key);
    const alternate = original && normalize(original);
    block.alternateKeys.push(alternate === key ? '' : alternate);
    block.years[pos] = year ?? 0;
    block.kinds[pos] = kind === 'tv' ? 1 : 0;
    block.ratings[pos] = rating === null ? 0 : Math.round(rating * 10) + 1;
    block.votes[pos] = votes;
    block.genres[pos] = genres;
    size++;
  }
}

function record(block, pos) {
  return {
    imdbId: imdbId(block,pos), name: block.names[pos], year: block.years[pos] || null,
    kind: block.kinds[pos] ? 'tv' : 'movie',
    rating: block.ratings[pos] ? (block.ratings[pos] - 1) / 10 : null, votes: block.votes[pos],
    genres: block.genres[pos],
  };
}
const imdbId = (block,pos) => 'tt' + String(block.ids[pos]).padStart(block.idLengths[pos],'0');

// Exact titles precede prefixes, whole-word starts and other multiword matches.
function quality(key, query, words) {
  if (!query || key === query) return 0;
  if (!key) return 4;
  if (key.startsWith(query)) return 1;
  for (const word of words) if (!key.includes(word)) return 4;
  return key.includes(' ' + query) ? 2 : 3;
}

function search(index, origins, rawQuery, offset = 0, excludeIds = [], options = {}) {
  const query = normalize(rawQuery);
  const genre = options.genre || 'all';
  const genreBit = GENRES.indexOf(genre);
  const genreMask = genreBit < 0 ? 0 : 1 << genreBit;
  const sort = ['rating','votes','year','title'].includes(options.sort) ? options.sort : 'relevance';
  const kind = ['movie','tv'].includes(options.kind) ? options.kind : 'all';
  const excluded = new Set(excludeIds.map(id => Number(id.slice(2))));
  const originMask = options.origins ?? ALL_ORIGINS;
  const key = JSON.stringify([query, [...excluded].sort((a,b) => a - b),genre,sort,kind,originMask]);
  if (lastSearch?.key !== key) {
    const matches = [];
    const words = query.split(' ');
    let globalIndex = 0;
    for (const block of index.blocks) {
      for (let pos = 0; pos < block.names.length; pos++, globalIndex++) {
        if (excluded.size && excluded.has(block.ids[pos])) continue;
        if (genre !== 'all' && !(block.genres[pos] & genreMask)) continue;
        if (kind !== 'all' && block.kinds[pos] !== (kind === 'tv' ? 1 : 0)) continue;
        let rank = quality(block.keys[pos],query,words);
        const alternate = block.alternateKeys[pos];
        if (rank > 0 && alternate) rank = Math.min(rank, quality(alternate,query,words));
        if (rank < 4 && (originMask === ALL_ORIGINS || matchesOrigin(origins,imdbId(block,pos),originMask))) {
          matches.push(globalIndex * 4 + rank);
        }
      }
    }
    const sorted = Uint32Array.from(matches);
    sorted.sort((a,b) => {
      const rankDiff = (a & 3) - (b & 3);
      if (sort === 'relevance' && rankDiff) return rankDiff;
      const ai = a >>> 2, bi = b >>> 2;
      const ab = index.blocks[ai >>> blockBits], bb = index.blocks[bi >>> blockBits];
      const ap = ai & blockMask, bp = bi & blockMask;
      if (sort === 'relevance') {
        return bb.votes[bp] - ab.votes[ap] || bb.ratings[bp] - ab.ratings[ap] || ab.ids[ap] - bb.ids[bp];
      }
      const primary = sort === 'title' ? compareText(ab.names[ap],bb.names[bp])
        : descendingKnown(ab[sort === 'rating' ? 'ratings' : sort === 'year' ? 'years' : 'votes'][ap],
          bb[sort === 'rating' ? 'ratings' : sort === 'year' ? 'years' : 'votes'][bp]);
      return primary || descendingKnown(ab.ratings[ap],bb.ratings[bp])
        || descendingKnown(ab.votes[ap],bb.votes[bp]) || compareText(ab.names[ap],bb.names[bp])
        || compareText('tt' + String(ab.ids[ap]).padStart(ab.idLengths[ap],'0'),
          'tt' + String(bb.ids[bp]).padStart(bb.idLengths[bp],'0'));
    });
    lastSearch = {key, sorted};
  }
  const sorted = lastSearch.sorted;
  const items = [];
  for (let i = offset; i < Math.min(offset + pageSize, sorted.length); i++) {
    const row = sorted[i] >>> 2;
    items.push(record(index.blocks[row >>> blockBits],row & blockMask));
  }
  return {items,total:sorted.length};
}

function lookup(index, ids) {
  const requested = [...new Set(ids)];
  const pending = new Set(requested.map(id => Number(id.slice(2))));
  const found = new Map();
  for (const block of index.blocks) {
    if (!pending.size) break;
    for (let pos = 0; pos < block.names.length; pos++) {
      if (!pending.delete(block.ids[pos])) continue;
      const item = record(block,pos);
      found.set(item.imdbId,item);
    }
  }
  return requested.filter(id => found.has(id)).map(id => found.get(id));
}

self.onmessage = async ({data}) => {
  try {
    ready ??= loadIndex().catch(error => { ready = undefined; throw error; });
    const index = await ready;
    const value = data.action === 'search'
      ? search(index, await loadOrigins(), data.query, data.offset, data.excludeIds, data)
      : lookup(index, data.ids);
    self.postMessage({ticket:data.ticket, value});
  } catch (error) {
    self.postMessage({ticket:data.ticket, error:error.message || 'HomeTV could not read the title index.'});
  }
};
