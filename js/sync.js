// Sincroniza registros entre aparelhos por um repositório PRIVADO do próprio usuário no GitHub.
// A chave do Gemini, o token e os áudios nunca são enviados.
const API = 'https://api.github.com';
const enc = (o) => { const b = new TextEncoder().encode(JSON.stringify(o)); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };

// dirs: { pasta no repositório: nome da coleção local }. Vence sempre a edição mais recente.
export function makeSync({ settings, saveSettings, all, get, put, dirs, skip = () => false, fetcher = (...a) => fetch(...a) }) {
  const gh = async (path, opt = {}) => {
    const r = await fetcher(`${API}/repos/${settings.sync.repo}${path}`, {
      ...opt, cache: 'no-store',
      headers: { Authorization: `Bearer ${settings.sync.token}`, Accept: opt.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (r.ok) return r.json();
    const e = new Error(r.status === 401 ? 'O GitHub recusou o token.' : r.status === 404 ? 'Repositório não encontrado, ou o token não tem acesso a ele.' : `O GitHub respondeu com erro ${r.status}.`);
    e.status = r.status;
    throw e;
  };
  const list = async (dir) => {
    try { return (await gh(`/contents/${dir}`)).filter((f) => f.type === 'file' && f.name.endsWith('.json')); }
    catch (e) { if (e.status === 404) return []; throw e; }
  };
  async function pull() {
    const { shas, pushed } = settings.sync;
    for (const [dir, store] of Object.entries(dirs)) for (const f of await list(dir)) {
      if (shas[f.path] === f.sha) continue;
      const remote = await gh(`/contents/${f.path}`, { raw: true });
      const local = await get(store, remote.id);
      if (!local || remote.updatedAt > local.updatedAt) await put(store, remote);
      if (!local || remote.updatedAt >= local.updatedAt) pushed[f.path] = remote.updatedAt;
      shas[f.path] = f.sha;
    }
  }
  async function push() {
    const { shas, pushed } = settings.sync;
    for (const [dir, store] of Object.entries(dirs)) for (const x of await all(store)) {
      const path = `${dir}/${x.id}.json`;
      if (skip(x) || pushed[path] === x.updatedAt) continue;
      const r = await gh(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'Atualiza registros', content: enc(x), ...(shas[path] && { sha: shas[path] }) }) });
      shas[path] = r.content.sha;
      pushed[path] = x.updatedAt;
    }
  }
  let running = null;
  async function once() {
    const repo = await gh('');
    if (!repo.private) throw new Error('Esse repositório é público. Use um privado: aqui vão registros pessoais.');
    for (let i = 0; ; i++) {
      await pull();
      try { await push(); break; } catch (e) { if (i < 2 && (e.status === 409 || e.status === 422)) continue; throw e; } // outro aparelho escreveu antes
    }
    settings.sync.at = Date.now();
  }
  return () => (settings.sync.repo && settings.sync.token ? (running ||= once().finally(() => { running = null; saveSettings(); })) : Promise.resolve());
}
