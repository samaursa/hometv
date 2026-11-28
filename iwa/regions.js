export const ORIGIN_REGIONS = Object.freeze([
  'Western','Indian (incl. Bollywood)','Korean','Japanese','China, Hong Kong & Taiwan',
  'Southeast Asian','Latin American & Caribbean','Other South Asian','Middle Eastern & North African',
  'Sub-Saharan African','Other regions','Unknown origin',
]);
export const WESTERN_ORIGIN = 1;
export const UNKNOWN_ORIGIN = 1 << (ORIGIN_REGIONS.length - 1);
export const ALL_ORIGINS = (1 << ORIGIN_REGIONS.length) - 1;
let loading;

export function loadOrigins() {
  loading ??= (async () => {
    const response = await fetch(new URL('./title-origins.json.gz',import.meta.url));
    if (!response.ok || !response.body) throw new Error('Could not read the title origin index.');
    const decoded = response.body.pipeThrough(new DecompressionStream('gzip'));
    return await new Response(decoded).json();
  })().catch(() => null);
  return loading;
}

export function matchesOrigin(index,id,selected) {
  if (!index || selected === ALL_ORIGINS) return true;
  return Boolean((index[id?.slice(2)] ?? UNKNOWN_ORIGIN) & selected);
}
