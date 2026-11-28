let worker;
let serial = 0;
const requests = new Map();
const workerHref = new URL('/index-worker.js', location.href).href;
const workerPolicy = globalThis.trustedTypes?.createPolicy('hometv-index-worker', {
  createScriptURL(value) {
    if (value !== workerHref) throw new TypeError('Unexpected HomeTV worker URL.');
    return workerHref;
  },
});

function failWorker() {
  worker?.terminate();
  worker = undefined;
  for (const request of requests.values()) request.reject(new Error('The HomeTV search worker stopped. Try again.'));
  requests.clear();
}

function request(data) {
  return new Promise((resolve,reject) => {
    if (!worker) {
      const script = workerPolicy ? workerPolicy.createScriptURL(workerHref) : workerHref;
      worker = new Worker(script, {type:'module'});
      worker.onerror = failWorker;
      worker.onmessageerror = failWorker;
      worker.onmessage = ({data}) => {
        const waiting = requests.get(data.ticket);
        if (!waiting) return;
        requests.delete(data.ticket);
        if (data.error) waiting.reject(new Error(data.error));
        else waiting.resolve(data.value);
      };
    }
    const ticket = ++serial;
    requests.set(ticket,{resolve,reject});
    try { worker.postMessage({...data,ticket}); }
    catch (error) { requests.delete(ticket); reject(error); }
  });
}

export function searchIndex(query, offset = 0, excludeIds = [], options = {}) {
  const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  return request({action:'search',query:String(query),offset:start,excludeIds:[...excludeIds],
    genre:options.genre || 'all',sort:options.sort || 'relevance',kind:options.kind || 'all',origins:options.origins});
}

export function resolveIds(ids) {
  const unique = [...new Set(ids)].filter(id => typeof id === 'string' && /^tt\d+$/.test(id));
  if (!unique.length) return Promise.resolve([]);
  return request({action:'lookup',ids:unique});
}
