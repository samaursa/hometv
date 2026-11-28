// Bit positions are part of the bundled index schema. Append new genres only.
export const GENRES = Object.freeze([
  'Action', 'Adult', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime',
  'Documentary', 'Drama', 'Family', 'Fantasy', 'Film-Noir', 'Game-Show', 'History',
  'Horror', 'Music', 'Musical', 'Mystery', 'News', 'Reality-TV', 'Romance', 'Sci-Fi',
  'Short', 'Sport', 'Talk-Show', 'Thriller', 'War', 'Western',
]);
export const SORTS = Object.freeze([
  {value:'rating', label:'Highest rated'}, {value:'votes', label:'Most voted'},
  {value:'year', label:'Newest release'}, {value:'title', label:'Title A–Z'},
]);

export function genreMask(names) {
  return names.reduce((mask, name) => {
    const bit = GENRES.indexOf(name);
    return bit < 0 ? mask : mask | (1 << bit);
  }, 0) >>> 0;
}

export function matchesGenre(item, genre = 'all') {
  if (!genre || genre === 'all') return true;
  const bit = GENRES.indexOf(genre);
  return bit >= 0 && Boolean((item.genres || 0) & (1 << bit));
}

export function descendingKnown(a, b) {
  const av = Number.isFinite(a) && a > 0 ? a : null;
  const bv = Number.isFinite(b) && b > 0 ? b : null;
  return av === null ? (bv === null ? 0 : 1) : bv === null ? -1 : bv - av;
}

const titleCollator = new Intl.Collator('en', {sensitivity:'base'});
export function compareText(a, b) {
  // A fixed locale keeps ordering independent of the device's display language.
  if (!a) return b ? 1 : 0;
  if (!b) return -1;
  return titleCollator.compare(String(a || ''), String(b || ''));
}

export function compareTitles(a, b, sort = 'rating') {
  if (sort === 'relevance') return 0;
  let primary;
  if (sort === 'title') primary = compareText(a.name, b.name);
  else if (sort === 'year') primary = descendingKnown(a.year, b.year);
  else if (sort === 'votes') primary = descendingKnown(a.votes, b.votes);
  else primary = descendingKnown(a.rating, b.rating);
  return primary || descendingKnown(a.rating, b.rating) || descendingKnown(a.votes, b.votes)
    || compareText(a.name, b.name) || compareText(a.imdbId, b.imdbId);
}

export function sortTitles(items, sort = 'rating') {
  return [...items].sort((a, b) => compareTitles(a, b, sort));
}
