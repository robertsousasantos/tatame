// Peças comuns: ajustes, banco local, criação de elementos e avisos.
export function makeStore(name, defaults, stores) {
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
  const saved = read(name);
  const settings = { ...structuredClone(defaults), ...saved, sync: { repo: '', token: '', shas: {}, pushed: {}, at: 0, ...saved.sync } };
  settings.device ||= Math.random().toString(36).slice(2, 8);
  // O Bordo mora no mesmo endereço: se já houver uma chave lá, aproveita.
  if (!('key' in saved)) settings.key = read('bordo').key || '';
  const saveSettings = (patch = {}) => { Object.assign(settings, patch); localStorage.setItem(name, JSON.stringify(settings)); };
  let dbp;
  const db = () => (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => stores.forEach((s) => r.result.createObjectStore(s, { keyPath: 'id' }));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
  const run = async (store, mode, fn) => {
    const tx = (await db()).transaction(store, mode);
    const req = fn(tx.objectStore(store));
    return new Promise((ok, no) => { tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => no(tx.error); });
  };
  return {
    settings, saveSettings,
    get: (s, id) => run(s, 'readonly', (o) => o.get(id)),
    all: (s) => run(s, 'readonly', (o) => o.getAll()),
    put: (s, v) => run(s, 'readwrite', (o) => o.put(v)),
    del: (s, id) => run(s, 'readwrite', (o) => o.delete(id)),
  };
}

export const $ = (id) => document.getElementById(id);
// Todo texto entra como texto puro: nada vindo do modelo vira HTML.
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
export const options = (sel, list, value) => sel.replaceChildren(...list.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let timer;
export function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { $('toast').hidden = true; }, 8000);
}

export function confirmTwice(btn, text, fn) {
  if (btn.dataset.sure) return fn();
  const old = btn.textContent;
  btn.dataset.sure = 1;
  btn.textContent = text;
  setTimeout(() => { delete btn.dataset.sure; btn.textContent = old; }, 4000);
}

export function views(map, first) {
  const show = (v) => {
    show.now = v;
    for (const k of Object.keys(map)) $(k).hidden = k !== v;
    document.querySelectorAll('nav button').forEach((b) => (b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    document.querySelector('main').scrollTop = 0;
    return map[v]();
  };
  document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => show(b.dataset.view); });
  show(first);
  return show;
}

export const micError = (e) => ({
  NotAllowedError: 'Sem permissão para o microfone. Libere no cadeado ao lado do endereço, ou nas configurações do app no Android.',
  NotFoundError: 'Nenhum microfone encontrado.', NotReadableError: 'O microfone está em uso por outro app.',
}[e.name] || `Não deu para começar: ${e.message}`);

export function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Campos de chave, sincronização, cópia e instalação, iguais em todos os apps.
export function bindSettings({ app, store, testKey, sync, syncError, afterImport, stores }) {
  const { settings, saveSettings } = store;
  $('key').value = settings.key;
  $('repo').value = settings.sync.repo;
  $('token').value = settings.sync.token;
  const syncText = () => { $('syncMsg').textContent = syncError() || (settings.sync.at ? `Sincronizado em ${new Date(settings.sync.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''); };
  syncText();
  $('testKey').onclick = async () => {
    saveSettings({ key: $('key').value.trim() });
    if (!settings.key) { $('keyMsg').textContent = 'Chave removida deste aparelho.'; return; }
    $('keyMsg').textContent = 'Testando…';
    try { await testKey(); $('keyMsg').textContent = 'Chave salva e funcionando.'; } catch (e) { $('keyMsg').textContent = e.status === 0 ? e.message : `O Google recusou a chave: ${e.message}`; }
  };
  $('syncNow').onclick = async () => {
    const repo = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) { $('syncMsg').textContent = 'Escreva no formato usuario/repositorio.'; return; }
    Object.assign(settings.sync, repo === settings.sync.repo ? {} : { shas: {}, pushed: {}, at: 0 }, { repo, token: $('token').value.trim() });
    saveSettings();
    $('syncMsg').textContent = 'Sincronizando…';
    await sync();
    syncText();
  };
  $('export').onclick = async () => {
    const data = { app, version: 1 };
    for (const s of stores) data[s] = await store.all(s);
    download(`${app}-${new Date().toLocaleDateString('sv')}.json`, data);
  };
  $('import').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== app) throw 0;
      for (const s of stores) for (const x of d[s] || []) { const mine = await store.get(s, x.id); if (!mine || x.updatedAt > mine.updatedAt) await store.put(s, x); }
      toast('Cópia restaurada.');
      afterImport();
    } catch { toast('Este arquivo não é uma cópia deste app.'); }
  };
  let ev;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ev = e; $('install').hidden = false; });
  $('install').onclick = async () => { await ev.prompt(); $('install').hidden = true; };
}

export function boot() {
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
