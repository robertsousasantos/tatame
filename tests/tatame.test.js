import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { makeSync } from '../js/sync.js';
const s = { name: 'Ana', role: 'r', company: 'c', segment: 's', briefing: 'b', dor: 'DOR', orcamento: 'ORC', decisao: 'DEC', objecao: 'OBJ', gatilho: 'GAT' };
const offer = { what: 'x', price: '', proof: '', target: '' };
test('instruções completas em todas as combinações', () => {
  for (const phase in E.PHASES) for (const buyer in E.BUYERS) for (const level of [1, 2, 3]) {
    const p = E.buyerPrompt({ s, offer, phase, buyer, level }) + E.scenarioPrompt({ offer, phase, buyer, custom: '' }) + E.reviewPrompt({ s, offer, phase, level, transcript: 't', share: 60, hasAudio: true, past: [] });
    assert.ok(!/undefined|\[object|null/.test(p)); for (const k of ['DOR', 'ORC', 'DEC', 'OBJ', 'GAT']) assert.ok(p.includes(k));
  }
  assert.ok(E.buyerPrompt({ s, offer, phase: 'preco', buyer: 'preco', level: 2, moment: 'PONTO' }).includes('PONTO'));
});
test('áudio longo cabe no limite do pedido', () => {
  const min = (n) => Array.from({ length: n * 60 * 25 }, () => new Int16Array(640));
  const len = (p) => p.chunks.reduce((a, c) => a + c.length, 0);
  let p = E.packAudio(min(5)); assert.equal(p.rate, 16000); assert.equal(len(p), 5 * 60 * 16000);
  p = E.packAudio(min(10)); assert.equal(p.rate, 8000); assert.equal(len(p), 10 * 60 * 8000);
  p = E.packAudio(min(30)); assert.ok(len(p) * 2 * 4 / 3 < 17e6);
});
test('fatia de fala e evolução', () => {
  assert.equal(E.shareOf(0, 0), 50); assert.equal(E.shareOf(30, 10), 75);
  const mk = (i, n) => ({ startedAt: i, review: { scores: [{ key: 'valor', score: n }] } });
  const v = E.progress([mk(4, 4), mk(1, 1), mk(2, 0), mk(3, 3), mk(5, 5), { startedAt: 9, deleted: true }]).find((x) => x.key === 'valor');
  assert.deepEqual(v.notes, [1, 3, 4, 5]); assert.equal(v.now, 4); assert.equal(v.before, 1);
});
test('sincronização: converge, não reenvia, respeita rascunhos e recusa repositório público', async () => {
  const remote = { private: true, files: new Map(), n: 0 };
  const dev = () => {
    const db = { a: new Map() }, settings = { sync: { repo: 'u/r', token: 't', shas: {}, pushed: {}, at: 0 } };
    const fetcher = async (u, o) => {
      const p = u.split('/repos/u/r')[1]; if (!p) return Response.json({ private: remote.private });
      const path = p.replace('/contents/', '');
      if (o.method === 'PUT') { const b = JSON.parse(o.body), old = remote.files.get(path); if (old?.sha !== b.sha) return new Response('{}', { status: 409 }); const sha = `s${++remote.n}`; remote.files.set(path, { sha, body: Buffer.from(b.content, 'base64').toString() }); return Response.json({ content: { sha } }); }
      if (remote.files.has(path)) return new Response(remote.files.get(path).body);
      return Response.json([...remote.files].map(([k, f]) => ({ type: 'file', name: k.split('/').pop(), path: k, sha: f.sha })));
    };
    return { db: db.a, sync: makeSync({ settings, saveSettings() {}, dirs: { 'tatame/x': 'a' }, skip: (x) => x.state === 'aberta', all: async (n) => [...db[n].values()], get: async (n, i) => db[n].get(i), put: async (n, v) => { db[n].set(v.id, v); }, fetcher }) };
  };
  const a = dev(), b = dev();
  a.db.set('1', { id: '1', t: 'ação', updatedAt: 1 }); a.db.set('2', { id: '2', state: 'aberta', updatedAt: 1 });
  await a.sync(); await b.sync(); assert.equal(b.db.get('1').t, 'ação'); assert.ok(!b.db.has('2'));
  b.db.set('1', { id: '1', deleted: true, updatedAt: 5 }); a.db.set('1', { id: '1', t: 'velho', updatedAt: 3 });
  await b.sync(); await a.sync(); assert.equal(a.db.get('1').deleted, true);
  const n = remote.n; await a.sync(); await b.sync(); assert.equal(remote.n, n);
  remote.private = false; await assert.rejects(a.sync(), /público/);
});
