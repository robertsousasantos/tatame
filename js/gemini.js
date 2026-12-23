// Chamadas ao Gemini fora da conversa ao vivo: respostas em JSON e lista de modelos.
import { toBase64 } from './audio.js';

let blocked = false;
globalThis.addEventListener?.('securitypolicyviolation', (e) => { if (/connect/.test(e.effectiveDirective || e.violatedDirective)) blocked = true; });
// Dentro da prévia do Claude (ou de outro quadro) a página não alcança o Google.
export const inPreview = () => typeof window !== 'undefined' && (window.top !== window || !/^(file|https?):$/.test(location.protocol));
export const PREVIEW_TEXT = 'Você está na prévia do Claude, que bloqueia a conexão com o Google. Baixe o arquivo e abra no Chrome: sua chave vai funcionar lá.';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const FALLBACK = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

export class ApiError extends Error {
  constructor(status, text) { super(text); this.status = status; }
}

export async function call(key, path, body, { timeout = 120000 } = {}) {
  let r;
  try {
    r = await fetch(`${API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    if (blocked || inPreview()) throw new ApiError(0, PREVIEW_TEXT);
    if (e.name === 'TimeoutError') throw new ApiError(0, 'O Google demorou demais para responder. Tente de novo.');
    throw new ApiError(0, navigator.onLine === false ? 'Este aparelho está sem internet.' : 'O navegador não conseguiu falar com o Google. Desative bloqueadores ou VPN e tente de novo.');
  }
  if (!r.ok) {
    const e = await r.json().catch(() => null);
    throw new ApiError(r.status, e?.error?.message || `Erro ${r.status}`);
  }
  return r.json();
}

export function parseJson(text) {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  return JSON.parse(t);
}

// O formato novo de saída estruturada vem primeiro; o antigo fica de reserva.
function bodies(prompt, audio, schema) {
  const parts = [];
  if (audio) parts.push({ inlineData: { mimeType: audio.mime || 'audio/wav', data: toBase64(audio.data || audio) } });
  parts.push({ text: prompt });
  const contents = [{ role: 'user', parts }];
  const now = { responseFormat: { text: { mimeType: 'application/json', schema } } };
  return [
    { contents, store: false, generationConfig: now }, // não guardar o pedido nos registros do Google
    { contents, generationConfig: { responseFormat: { text: { mimeType: 'application/json', schema } } } },
    { contents, generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema } },
  ];
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function askJson({ key, model, prompt, wav, schema, pause = wait }) {
  let last;
  for (const m of [...new Set([model, ...FALLBACK])]) {
    let shape = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await call(key, `models/${m}:generateContent`, bodies(prompt, wav, schema)[shape]);
        const text = (res.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        return parseJson(text);
      } catch (e) {
        last = e;
        if (e.status === 0 || e.status === 401 || e.status === 403 || /api key/i.test(e.message)) throw e;
        if (e.status === 400) { if (shape < 2) { shape++; continue; } break; }
        if (e.status === 404) break;
        if (attempt < 3) await pause(1500 * 2 ** attempt); // 429, 5xx ou JSON quebrado
      }
    }
  }
  throw last instanceof ApiError ? last : new ApiError(-1, 'O Gemini devolveu uma resposta que não deu para ler.');
}

export async function listModels(key) {
  const out = [];
  let token = '';
  do {
    const r = await call(key, `models?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
    out.push(...(r.models || []));
    token = r.nextPageToken || '';
  } while (token);
  const id = (m) => m.name.replace('models/', '');
  const can = (m, x) => (m.supportedGenerationMethods || []).includes(x);
  return {
    live: out.filter((m) => can(m, 'bidiGenerateContent') && !/translate|transcribe|duplex|lyria/.test(m.name)).map(id),
    text: out.filter((m) => can(m, 'generateContent') && /gemini-\d/.test(m.name) && !/image|tts|live|audio|embedding|robotics|computer|omni/.test(m.name)).map(id),
  };
}

