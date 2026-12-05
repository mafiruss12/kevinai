import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const TIMEOUT_MS = 15_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const OVERLOAD_COOLDOWN_MS = 30_000;
const MAX_LOGS = 200;
const MAX_RETRY_QUEUE = 50;
const MAX_CACHE = 100;

type ChatMode = 'general' | 'code' | 'vision' | 'reasoning' | 'search';

interface ProviderConfig {
  id: string;
  name: string;
  kind: 'gemini' | 'openai_compat' | 'ollama';
  endpoint: string;
  defaultModel: string;
  visionModel?: string;
  codeModel?: string;
  supportsVision: boolean;
  supportsSearch: boolean;
  envKeys: string[];
  multiEnvKey?: string;
  freeTierNote: string;
  signupUrl: string;
}

interface ProviderRuntimeState {
  keyIndex: number;
  cooldownUntil: number;
  lastError: string | null;
  lastStatus: number | null;
  successCount: number;
  failureCount: number;
  fallbackTriggeredCount: number;
  totalLatencyMs: number;
  lastLatencyMs: number | null;
  lastUsedAt: string | null;
}

interface RouteLogEntry {
  id: string;
  timestamp: string;
  event: 'success' | 'fallback' | 'error' | 'cache' | 'queued' | 'simulated_fault' | 'media';
  providerId: string;
  providerName: string;
  model: string;
  httpStatus: number | null;
  latencyMs: number;
  reason: string;
  mode: string;
  keySlot?: string;
}

interface RetryQueueItem {
  id: string;
  createdAt: string;
  mode: ChatMode;
  promptPreview: string;
  reason: string;
  attempts: number;
}

interface OpenRouterFreeModel {
  id: string;
  name: string;
  contextLength: number;
  modality: string;
  description: string;
}

interface IncomingAttachment {
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  dataBase64: string;
}

interface IncomingMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface WebSource {
  title: string;
  url: string;
}

interface RouteResult {
  content: string;
  providerId: string;
  providerName: string;
  modelUsed: string;
  latencyMs: number;
  fallbackCount: number;
  attempts: Array<{
    providerName: string;
    model: string;
    status: string;
    latencyMs: number;
  }>;
  sources: WebSource[];
  fromCache?: boolean;
  fallbackMode?: 'live' | 'cache' | 'ollama' | 'queued';
  queuedId?: string;
}

const PROVIDERS: ProviderConfig[] = [
  {
    id: 'openrouter_free',
    name: 'OpenRouter Free',
    kind: 'openai_compat',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'openrouter/free',
    codeModel: 'qwen/qwen3-coder:free',
    visionModel: 'openrouter/free',
    supportsVision: true,
    supportsSearch: false,
    envKeys: ['OPENROUTER_API_KEY'],
    multiEnvKey: 'OPENROUTER_API_KEYS',
    freeTierNote: 'Routeur méta gratuit (:free) + rotation multi-clés',
    signupUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'gemini_hydrogen',
    name: 'Google Gemini Free',
    kind: 'gemini',
    endpoint: 'sdk://@google/genai/gemini-4-hydrogen',
    defaultModel: 'gemini-4-hydrogen',
    codeModel: 'gemini-4-hydrogen',
    visionModel: 'gemini-4-hydrogen',
    supportsVision: true,
    supportsSearch: true,
    envKeys: ['GEMINI_API_KEY'],
    freeTierNote: 'Palier gratuit multimodal + recherche Web Google',
    signupUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'groq_free',
    name: 'Groq Free',
    kind: 'openai_compat',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    codeModel: 'llama-3.3-70b-versatile',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['GROQ_API_KEY'],
    multiEnvKey: 'GROQ_API_KEYS',
    freeTierNote: 'Inférence LPU ultra-rapide, quota gratuit quotidien',
    signupUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'cerebras_free',
    name: 'Cerebras Free',
    kind: 'openai_compat',
    endpoint: 'https://api.cerebras.ai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b',
    codeModel: 'qwen-3-32b',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['CEREBRAS_API_KEY'],
    multiEnvKey: 'CEREBRAS_API_KEYS',
    freeTierNote: 'Quota gratuit généreux très faible latence',
    signupUrl: 'https://cloud.cerebras.ai',
  },
  {
    id: 'mistral_free',
    name: 'Mistral La Plateforme',
    kind: 'openai_compat',
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'mistral-small-latest',
    codeModel: 'codestral-latest',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['MISTRAL_API_KEY'],
    freeTierNote: 'Palier Experiment gratuit, excellent en français',
    signupUrl: 'https://console.mistral.ai',
  },
  {
    id: 'github_models',
    name: 'GitHub Models Free',
    kind: 'openai_compat',
    endpoint: 'https://models.inference.ai.azure.com/chat/completions',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    codeModel: 'gpt-4o-mini',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['GITHUB_MODELS_TOKEN'],
    freeTierNote: 'Modèles gratuits via jeton personnel GitHub',
    signupUrl: 'https://github.com/marketplace/models',
  },
  {
    id: 'sambanova_free',
    name: 'SambaNova Cloud',
    kind: 'openai_compat',
    endpoint: 'https://api.sambanova.ai/v1/chat/completions',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    codeModel: 'Qwen2.5-Coder-32B-Instruct',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['SAMBANOVA_API_KEY'],
    freeTierNote: 'Accès gratuit rapide Llama & Qwen',
    signupUrl: 'https://cloud.sambanova.ai',
  },
  {
    id: 'huggingface_free',
    name: 'Hugging Face Router',
    kind: 'openai_compat',
    endpoint: 'https://router.huggingface.co/v1/chat/completions',
    defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',
    codeModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['HF_API_TOKEN', 'HUGGINGFACE_API_KEY'],
    freeTierNote: 'Crédits mensuels gratuits + génération images',
    signupUrl: 'https://huggingface.co/settings/tokens',
  },
  {
    id: 'gemini_lite',
    name: 'Google Gemini Lite Free',
    kind: 'gemini',
    endpoint: 'sdk://@google/genai/gemini-3.1-flash-lite',
    defaultModel: 'gemini-3.1-flash-lite',
    codeModel: 'gemini-3.1-flash-lite',
    visionModel: 'gemini-3.1-flash-lite',
    supportsVision: true,
    supportsSearch: false,
    envKeys: ['GEMINI_API_KEY'],
    freeTierNote: 'Secours léger palier gratuit',
    signupUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'ollama_local',
    name: 'Ollama Local (Plan B)',
    kind: 'ollama',
    endpoint: `${(process.env.OLLAMA_BASE_URL || '').replace(/\/+$/, '')}/v1/chat/completions`,
    defaultModel: process.env.OLLAMA_MODEL || 'llama3.2',
    supportsVision: false,
    supportsSearch: false,
    envKeys: ['OLLAMA_BASE_URL'],
    freeTierNote: 'Zéro limite en local si OLLAMA_BASE_URL est défini',
    signupUrl: 'https://ollama.com',
  },
];

const providerStates = new Map<string, ProviderRuntimeState>();
for (const p of PROVIDERS) {
  providerStates.set(p.id, {
    keyIndex: 0,
    cooldownUntil: 0,
    lastError: null,
    lastStatus: null,
    successCount: 0,
    failureCount: 0,
    fallbackTriggeredCount: 0,
    totalLatencyMs: 0,
    lastLatencyMs: null,
    lastUsedAt: null,
  });
}

const routeLogs: RouteLogEntry[] = [];
const retryQueue: RetryQueueItem[] = [];
const responseCache = new Map<string, { content: string; providerName: string; modelUsed: string; cachedAt: number }>();

let cachedOpenRouterModels: { fetchedAt: number; models: OpenRouterFreeModel[] } = {
  fetchedAt: 0,
  models: [],
};

function pushLog(entry: Omit<RouteLogEntry, 'id' | 'timestamp'>): RouteLogEntry {
  const full: RouteLogEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
  routeLogs.unshift(full);
  if (routeLogs.length > MAX_LOGS) {
    routeLogs.length = MAX_LOGS;
  }
  return full;
}

function getProviderKeys(p: ProviderConfig): string[] {
  if (p.kind === 'ollama') {
    const base = (process.env.OLLAMA_BASE_URL || '').trim();
    return base ? ['ollama-local'] : [];
  }
  const keys: string[] = [];
  if (p.multiEnvKey) {
    const raw = process.env[p.multiEnvKey] || '';
    for (const part of raw.split(',')) {
      const cleaned = part.trim();
      if (cleaned && !keys.includes(cleaned)) keys.push(cleaned);
    }
  }
  for (const envName of p.envKeys) {
    const val = (process.env[envName] || '').trim();
    if (val && !keys.includes(val)) keys.push(val);
  }
  return keys;
}

function getCacheKey(mode: string, messages: IncomingMessage[], preferredModel?: string): string {
  const normalized = JSON.stringify({
    mode,
    preferredModel: preferredModel || '',
    messages: messages.slice(-6).map((m) => ({ r: m.role, c: m.content.trim().toLowerCase() })),
  });
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function safeParseJson<T>(raw: string): T | null {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidates.unshift(fenceMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function sanitizeSvg(svg: string): string | null {
  const start = svg.indexOf('<svg');
  const end = svg.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return null;
  let cleaned = svg.slice(start, end + 6);
  // Strip any active scripts, foreignObject, event handlers, or javascript/data hrefs
  cleaned = cleaned
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*(?:"(?:javascript:|data:|https?:)[^"]*"|'(?:javascript:|data:|https?:)[^']*')/gi, '')
    .replace(/url\(\s*['"]?(?:https?:|javascript:|data:)[^)]*\)/gi, 'none');
  if (!cleaned.includes('viewBox=')) {
    cleaned = cleaned.replace('<svg', '<svg viewBox="0 0 1024 1024"');
  }
  return cleaned;
}

function generateProceduralEditorialSvg(prompt: string, aspectRatio: string): string {
  const hash = crypto.createHash('sha256').update(prompt).digest();
  const palettes = [
    { bg: '#F4F1EA', fg: '#171715', a1: '#1D4ED8', a2: '#C8BFB0', a3: '#D97706' },
    { bg: '#111317', fg: '#F3F2EE', a1: '#60A5FA', a2: '#2B303A', a3: '#F59E0B' },
    { bg: '#EFECE6', fg: '#1C1B18', a1: '#0F766E', a2: '#C7C1B5', a3: '#B45309' },
    { bg: '#14171A', fg: '#EAE7E0', a1: '#38BDF8', a2: '#272D33', a3: '#E11D48' },
    { bg: '#F6F4EF', fg: '#18181B', a1: '#4338CA', a2: '#D4CFC4', a3: '#059669' },
  ];
  const pal = palettes[hash[0] % palettes.length];
  const dims: Record<string, [number, number]> = {
    '1:1': [1024, 1024],
    '4:3': [1024, 768],
    '16:9': [1280, 720],
    '9:16': [720, 1280],
  };
  const [w, h] = dims[aspectRatio] || [1024, 1024];
  const cx = Math.round(w * (0.32 + (hash[1] / 255) * 0.36));
  const cy = Math.round(h * (0.3 + (hash[2] / 255) * 0.32));
  const r1 = Math.round(Math.min(w, h) * (0.22 + (hash[3] / 255) * 0.14));
  const r2 = Math.round(r1 * 0.58);
  const safeLabel = prompt
    .replace(/[<>&"']/g, ' ')
    .trim()
    .slice(0, 56);

  const rings = [0, 1, 2, 3, 4]
    .map((i) => {
      const rr = r1 + i * 38;
      const op = (0.28 - i * 0.045).toFixed(2);
      return `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="none" stroke="${pal.fg}" stroke-opacity="${op}" stroke-width="1"/>`;
    })
    .join('\n  ');

  const bars = [0, 1, 2, 3, 4, 5, 6]
    .map((i) => {
      const bx = Math.round(w * 0.08 + i * ((w * 0.84) / 7));
      const bh = Math.round(h * (0.1 + ((hash[4 + i] || 90) / 255) * 0.28));
      const by = Math.round(h * 0.78 - bh);
      const fill = i % 3 === 0 ? pal.a1 : i % 3 === 1 ? pal.a2 : pal.a3;
      const op = i % 3 === 1 ? '0.45' : '0.82';
      return `<rect x="${bx}" y="${by}" width="${Math.round((w * 0.84) / 9)}" height="${bh}" rx="4" fill="${fill}" fill-opacity="${op}"/>`;
    })
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <defs>
    <linearGradient id="gBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${pal.bg}"/>
      <stop offset="100%" stop-color="${pal.a2}" stop-opacity="0.35"/>
    </linearGradient>
    <radialGradient id="gGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${pal.a1}" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="${pal.a1}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gGlass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${pal.fg}" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="${pal.fg}" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="${pal.bg}"/>
  <rect width="${w}" height="${h}" fill="url(#gBg)"/>
  <g opacity="0.18" stroke="${pal.fg}" stroke-width="0.75">
    <line x1="${Math.round(w * 0.08)}" y1="0" x2="${Math.round(w * 0.08)}" y2="${h}"/>
    <line x1="${Math.round(w * 0.5)}" y1="0" x2="${Math.round(w * 0.5)}" y2="${h}"/>
    <line x1="${Math.round(w * 0.92)}" y1="0" x2="${Math.round(w * 0.92)}" y2="${h}"/>
    <line x1="0" y1="${Math.round(h * 0.22)}" x2="${w}" y2="${Math.round(h * 0.22)}"/>
    <line x1="0" y1="${Math.round(h * 0.78)}" x2="${w}" y2="${Math.round(h * 0.78)}"/>
  </g>
  <circle cx="${cx}" cy="${cy}" r="${Math.round(r1 * 1.45)}" fill="url(#gGlow)" opacity="0.4"/>
  ${rings}
  ${bars}
  <circle cx="${cx}" cy="${cy}" r="${r1}" fill="url(#gGlass)" stroke="${pal.fg}" stroke-opacity="0.35" stroke-width="1.5"/>
  <circle cx="${Math.round(cx + r2 * 0.45)}" cy="${Math.round(cy - r2 * 0.3)}" r="${r2}" fill="${pal.a1}" fill-opacity="0.88"/>
  <circle cx="${Math.round(cx - r2 * 0.55)}" cy="${Math.round(cy + r2 * 0.45)}" r="${Math.round(r2 * 0.36)}" fill="${pal.a3}" fill-opacity="0.9"/>
  <line x1="${Math.round(w * 0.08)}" y1="${Math.round(h * 0.85)}" x2="${Math.round(w * 0.92)}" y2="${Math.round(h * 0.85)}" stroke="${pal.fg}" stroke-opacity="0.25" stroke-width="1"/>
  <text x="${Math.round(w * 0.08)}" y="${Math.round(h * 0.9)}" font-family="Georgia, serif" font-size="${Math.round(Math.min(w, h) * 0.032)}" fill="${pal.fg}" fill-opacity="0.9">${safeLabel || 'Kevin IA Studio'}</text>
  <text x="${Math.round(w * 0.92)}" y="${Math.round(h * 0.9)}" text-anchor="end" font-family="monospace" font-size="${Math.round(Math.min(w, h) * 0.018)}" fill="${pal.fg}" fill-opacity="0.55">KEVIN IA · ${aspectRatio}</text>
</svg>`;
}

function getOrderedProviders(mode: ChatMode, hasMedia: boolean, useWebSearch: boolean, preferredModel?: string): ProviderConfig[] {
  const list = [...PROVIDERS];
  const score = (p: ProviderConfig): number => {
    if (preferredModel && preferredModel.includes(':free') && p.id === 'openrouter_free') return 0;
    if ((useWebSearch || mode === 'search') && p.supportsSearch) return 1;
    if (hasMedia && p.supportsVision) return p.id === 'gemini_hydrogen' ? 1 : 2;
    if (p.id === 'openrouter_free') return 3;
    if (p.id === 'gemini_hydrogen') return 4;
    if (p.id === 'groq_free') return 5;
    if (p.id === 'cerebras_free') return 6;
    if (p.id === 'mistral_free') return 7;
    if (p.id === 'github_models') return 8;
    if (p.id === 'sambanova_free') return 9;
    if (p.id === 'huggingface_free') return 10;
    if (p.id === 'gemini_lite') return 11;
    return 20;
  };
  return list.sort((a, b) => score(a) - score(b));
}

function pickModelForProvider(p: ProviderConfig, mode: ChatMode, hasMedia: boolean, preferredModel?: string): string {
  if (p.id === 'openrouter_free' && preferredModel && preferredModel.trim()) {
    const clean = preferredModel.trim();
    if (clean === 'openrouter/free' || clean.endsWith(':free')) {
      return clean;
    }
  }
  if (hasMedia && p.visionModel) return p.visionModel;
  if (mode === 'code' && p.codeModel) return p.codeModel;
  return p.defaultModel;
}

class ProviderHttpError extends Error {
  status: number | null;
  isTimeout: boolean;
  constructor(message: string, status: number | null, isTimeout = false) {
    super(message);
    this.status = status;
    this.isTimeout = isTimeout;
  }
}

async function callGeminiProvider(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: IncomingMessage[],
  attachments: IncomingAttachment[],
  useWebSearch: boolean
): Promise<{ text: string; sources: WebSource[] }> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m, idx, arr) => {
      const isLastUser = idx === arr.length - 1 && m.role === 'user';
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (isLastUser && attachments.length > 0) {
        for (const att of attachments.slice(0, 4)) {
          if (att.dataBase64 && att.mimeType.startsWith('image/')) {
            parts.push({
              inlineData: {
                mimeType: att.mimeType,
                data: att.dataBase64,
              },
            });
          }
        }
      }
      parts.push({ text: m.content });
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

  const config: Record<string, unknown> = {
    systemInstruction: systemPrompt,
  };
  if (useWebSearch && model === 'gemini-4-hydrogen') {
    config.tools = [{ googleSearch: {} }];
  }

  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new ProviderHttpError(`Délai dépassé (${TIMEOUT_MS / 1000}s)`, 408, true));
    }, TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents,
        config,
      }),
      timeoutPromise,
    ]);

    const text = (response.text || '').trim();
    if (!text) {
      throw new ProviderHttpError('Réponse vide du modèle Gemini', 502);
    }

    const sources: WebSource[] = [];
    const seen = new Set<string>();
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        const uri = ch?.web?.uri;
        const title = ch?.web?.title || uri;
        if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
          seen.add(uri);
          sources.push({ title: String(title).slice(0, 120), url: uri });
        }
      }
    }
    return { text, sources };
  } catch (err: unknown) {
    if (err instanceof ProviderHttpError) throw err;
    const anyErr = err as { status?: number; code?: number; message?: string };
    const status = typeof anyErr?.status === 'number'
      ? anyErr.status
      : typeof anyErr?.code === 'number'
        ? anyErr.code
        : null;
    const msg = anyErr?.message || 'Erreur Gemini inconnue';
    if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource_exhausted')) {
      throw new ProviderHttpError(msg.slice(0, 220), 429);
    }
    if (msg.includes('503') || msg.toLowerCase().includes('unavailable') || msg.toLowerCase().includes('overloaded')) {
      throw new ProviderHttpError(msg.slice(0, 220), 503);
    }
    throw new ProviderHttpError(msg.slice(0, 220), status);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

async function callOpenAiCompatProvider(
  provider: ProviderConfig,
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: IncomingMessage[],
  attachments: IncomingAttachment[]
): Promise<{ text: string; sources: WebSource[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages
      .filter((m) => m.role !== 'system')
      .map((m, idx, arr) => {
        const isLastUser = idx === arr.length - 1 && m.role === 'user';
        if (isLastUser && provider.supportsVision && attachments.length > 0) {
          const contentParts: Array<
            { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
          > = [{ type: 'text', text: m.content }];
          for (const att of attachments.slice(0, 3)) {
            if (att.dataBase64 && att.mimeType.startsWith('image/')) {
              contentParts.push({
                type: 'image_url',
                image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
              });
            }
          }
          return { role: m.role, content: contentParts };
        }
        return { role: m.role, content: m.content };
      }),
  ];

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (provider.kind !== 'ollama') {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (provider.id === 'openrouter_free') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
    headers['X-Title'] = 'Kevin IA Studio';
  }

  try {
    const endpoint =
      provider.kind === 'ollama'
        ? `${(process.env.OLLAMA_BASE_URL || '').replace(/\/+$/, '')}/v1/chat/completions`
        : provider.endpoint;

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: formattedMessages,
        max_tokens: 2048,
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const bodyText = await resp.text();
        if (bodyText) detail = `HTTP ${resp.status}: ${bodyText.slice(0, 180)}`;
      } catch {
        // ignore body read error
      }
      throw new ProviderHttpError(detail, resp.status);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent.trim()
        : Array.isArray(rawContent)
          ? rawContent.map((p) => p.text || '').join('\n').trim()
          : '';

    if (!text) {
      throw new ProviderHttpError('Réponse vide du fournisseur', 502);
    }
    return { text, sources: [] };
  } catch (err: unknown) {
    if (err instanceof ProviderHttpError) throw err;
    const anyErr = err as { name?: string; message?: string };
    if (anyErr?.name === 'AbortError') {
      throw new ProviderHttpError(`Délai expiré (${TIMEOUT_MS / 1000}s)`, 408, true);
    }
    throw new ProviderHttpError((anyErr?.message || 'Erreur réseau').slice(0, 200), null);
  } finally {
    clearTimeout(timer);
  }
}

async function tryPythonRouterDelegation(payload: {
  messages: IncomingMessage[];
  mode: ChatMode;
  preferredModel?: string;
}): Promise<RouteResult | null> {
  const pyUrl = (process.env.PYTHON_ROUTER_URL || '').trim().replace(/\/+$/, '');
  if (!pyUrl || !/^https?:\/\//i.test(pyUrl)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);
  try {
    const resp = await fetch(`${pyUrl}/v1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: payload.messages,
        mode: payload.mode,
        preferred_model: payload.preferredModel,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      content?: string;
      provider?: string;
      model?: string;
      latency_ms?: number;
      fallback_count?: number;
    };
    if (!data.content) return null;
    pushLog({
      event: 'success',
      providerId: 'python_router',
      providerName: `Python FastAPI → ${data.provider || 'LLM'}`,
      model: data.model || 'auto',
      httpStatus: 200,
      latencyMs: Math.round(data.latency_ms || 0),
      reason: 'Délégué au routeur FastAPI Python',
      mode: payload.mode,
    });
    return {
      content: data.content,
      providerId: 'python_router',
      providerName: `Python FastAPI → ${data.provider || 'LLM'}`,
      modelUsed: data.model || 'auto',
      latencyMs: Math.round(data.latency_ms || 0),
      fallbackCount: Number(data.fallback_count || 0),
      attempts: [
        {
          providerName: `Python FastAPI → ${data.provider || 'LLM'}`,
          model: data.model || 'auto',
          status: '200 OK',
          latencyMs: Math.round(data.latency_ms || 0),
        },
      ],
      sources: [],
      fallbackMode: 'live',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function routeChatRequest(options: {
  messages: IncomingMessage[];
  systemPrompt: string;
  mode: ChatMode;
  attachments?: IncomingAttachment[];
  useWebSearch?: boolean;
  preferredModel?: string;
  simulateFault?: '429' | '503' | 'timeout' | null;
  skipCache?: boolean;
}): Promise<RouteResult> {
  const {
    messages,
    systemPrompt,
    mode,
    attachments = [],
    useWebSearch = false,
    preferredModel,
    simulateFault = null,
    skipCache = false,
  } = options;

  const hasMedia = attachments.length > 0;

  // Optional delegation to external Python FastAPI router when text-only & no search grounding
  if (!hasMedia && !useWebSearch && !simulateFault && process.env.PYTHON_ROUTER_URL) {
    const delegated = await tryPythonRouterDelegation({ messages, mode, preferredModel });
    if (delegated) return delegated;
  }

  const ordered = getOrderedProviders(mode, hasMedia, useWebSearch, preferredModel);
  const attempts: RouteResult['attempts'] = [];
  let fallbackCount = 0;
  let simulatedOnce = false;
  const now = Date.now();

  for (const provider of ordered) {
    const keys = getProviderKeys(provider);
    if (keys.length === 0) continue;

    const state = providerStates.get(provider.id)!;
    if (state.cooldownUntil > now) {
      const remainingSec = Math.ceil((state.cooldownUntil - now) / 1000);
      attempts.push({
        providerName: provider.name,
        model: provider.defaultModel,
        status: `Pause (${remainingSec}s)`,
        latencyMs: 0,
      });
      continue;
    }

    const model = pickModelForProvider(provider, mode, hasMedia, preferredModel);

    // Optional on-demand fault simulation for the first configured provider
    if (simulateFault && !simulatedOnce) {
      simulatedOnce = true;
      fallbackCount += 1;
      state.fallbackTriggeredCount += 1;
      const code = simulateFault === '429' ? 429 : simulateFault === '503' ? 503 : 408;
      const reason =
        simulateFault === '429'
          ? 'Simulation test : HTTP 429 (quota atteint) → bascule immédiate'
          : simulateFault === '503'
            ? 'Simulation test : HTTP 503 (surcharge) → bascule immédiate'
            : 'Simulation test : Expiration 15s → bascule immédiate';
      pushLog({
        event: 'simulated_fault',
        providerId: provider.id,
        providerName: provider.name,
        model,
        httpStatus: code,
        latencyMs: simulateFault === 'timeout' ? 15000 : 120,
        reason,
        mode,
      });
      attempts.push({
        providerName: provider.name,
        model,
        status: `Simulé ${code}`,
        latencyMs: simulateFault === 'timeout' ? 15000 : 120,
      });
      continue;
    }

    // Rotate through all available official keys for this provider
    for (let k = 0; k < keys.length; k++) {
      const slotIdx = (state.keyIndex + k) % keys.length;
      const apiKey = keys[slotIdx];
      const keySlot = keys.length > 1 ? `clé ${slotIdx + 1}/${keys.length}` : 'clé 1/1';
      const t0 = Date.now();

      try {
        const res =
          provider.kind === 'gemini'
            ? await callGeminiProvider(apiKey, model, systemPrompt, messages, attachments, useWebSearch || mode === 'search')
            : await callOpenAiCompatProvider(provider, apiKey, model, systemPrompt, messages, attachments);

        const latencyMs = Date.now() - t0;
        state.keyIndex = (slotIdx + 1) % keys.length;
        state.successCount += 1;
        state.totalLatencyMs += latencyMs;
        state.lastLatencyMs = latencyMs;
        state.lastStatus = 200;
        state.lastError = null;
        state.lastUsedAt = new Date().toISOString();

        pushLog({
          event: 'success',
          providerId: provider.id,
          providerName: provider.name,
          model,
          httpStatus: 200,
          latencyMs,
          reason:
            fallbackCount > 0
              ? `Réponse réussie après ${fallbackCount} bascule(s)`
              : 'Réponse directe réussie',
          mode,
          keySlot,
        });

        attempts.push({
          providerName: provider.name,
          model,
          status: '200 OK',
          latencyMs,
        });

        if (!hasMedia && !skipCache) {
          const cacheKey = getCacheKey(mode, messages, preferredModel);
          responseCache.set(cacheKey, {
            content: res.text,
            providerName: provider.name,
            modelUsed: model,
            cachedAt: Date.now(),
          });
          if (responseCache.size > MAX_CACHE) {
            const oldestKey = responseCache.keys().next().value;
            if (oldestKey) responseCache.delete(oldestKey);
          }
        }

        return {
          content: res.text,
          providerId: provider.id,
          providerName: provider.name,
          modelUsed: model,
          latencyMs,
          fallbackCount,
          attempts,
          sources: res.sources,
          fallbackMode: provider.kind === 'ollama' ? 'ollama' : 'live',
        };
      } catch (err: unknown) {
        const latencyMs = Date.now() - t0;
        const pErr = err instanceof ProviderHttpError ? err : new ProviderHttpError('Erreur inconnue', null);
        state.failureCount += 1;
        state.lastStatus = pErr.status;
        state.lastError = pErr.message;
        state.lastLatencyMs = latencyMs;
        fallbackCount += 1;
        state.fallbackTriggeredCount += 1;

        const isRateLimit = pErr.status === 429;
        const isOverloadOrTimeout = pErr.status === 503 || pErr.status === 502 || pErr.status === 504 || pErr.isTimeout;
        const reason = isRateLimit
          ? `HTTP 429 (quota atteint) · bascule vers suivant`
          : pErr.isTimeout
            ? `Timeout 15s dépassé · bascule vers suivant`
            : isOverloadOrTimeout
              ? `HTTP ${pErr.status} (surcharge) · bascule vers suivant`
              : `${pErr.message.slice(0, 140)} · bascule`;

        pushLog({
          event: 'fallback',
          providerId: provider.id,
          providerName: provider.name,
          model,
          httpStatus: pErr.status,
          latencyMs,
          reason,
          mode,
          keySlot,
        });

        attempts.push({
          providerName: provider.name,
          model,
          status: pErr.isTimeout ? 'Timeout 15s' : pErr.status ? `HTTP ${pErr.status}` : 'Erreur',
          latencyMs,
        });

        // Apply cooldown only when all keys for this provider were tried
        if (k === keys.length - 1) {
          if (isRateLimit) {
            state.cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
          } else if (isOverloadOrTimeout) {
            state.cooldownUntil = Date.now() + OVERLOAD_COOLDOWN_MS;
          }
        }
      }
    }
  }

  // === PLAN B: Cache local si tous les fournisseurs ont échoué ===
  if (!hasMedia) {
    const cacheKey = getCacheKey(mode, messages, preferredModel);
    const cached = responseCache.get(cacheKey);
    if (cached) {
      pushLog({
        event: 'cache',
        providerId: 'local_cache',
        providerName: 'Cache local (Plan B)',
        model: cached.modelUsed,
        httpStatus: 200,
        latencyMs: 1,
        reason: 'Tous les fournisseurs indisponibles · réponse servie depuis le cache',
        mode,
      });
      return {
        content: cached.content,
        providerId: 'local_cache',
        providerName: `Cache (${cached.providerName})`,
        modelUsed: cached.modelUsed,
        latencyMs: 1,
        fallbackCount,
        attempts,
        sources: [],
        fromCache: true,
        fallbackMode: 'cache',
      };
    }
  }

  // === PLAN B2: Mise en file d'attente de reprise ===
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const queuedId = crypto.randomUUID().slice(0, 8);
  retryQueue.unshift({
    id: queuedId,
    createdAt: new Date().toISOString(),
    mode,
    promptPreview: lastUserMsg.slice(0, 140),
    reason: attempts.length === 0 ? 'Aucune clé API configurée côté serveur' : 'Tous les fournisseurs gratuits ont atteint leur limite',
    attempts: attempts.length,
  });
  if (retryQueue.length > MAX_RETRY_QUEUE) retryQueue.length = MAX_RETRY_QUEUE;

  pushLog({
    event: 'queued',
    providerId: 'retry_queue',
    providerName: 'File de reprise (Plan B)',
    model: 'aucun',
    httpStatus: 503,
    latencyMs: 0,
    reason: `Requête #${queuedId} mise en file d'attente après ${attempts.length} tentative(s)`,
    mode,
  });

  const message =
    attempts.length === 0
      ? `Aucun fournisseur LLM gratuit n'a de clé configurée côté serveur. Ajoutez vos variables d'environnement officielles (\`OPENROUTER_API_KEY\`, \`GROQ_API_KEY\`, \`CEREBRAS_API_KEY\`, \`MISTRAL_API_KEY\`, \`GEMINI_API_KEY\` ou \`OLLAMA_BASE_URL\`) puis relancez. Votre requête a été enregistrée dans la file de reprise (#${queuedId}).`
      : `Tous les fournisseurs gratuits configurés sont temporairement indisponibles ou en limite de quota (${attempts.length} tentative(s) journalisées). Le coupe-circuit réactivera automatiquement les fournisseurs après leur pause (30 à 60 s). Votre requête est sauvegardée dans la file de reprise (#${queuedId}) — consultez **État IA** pour voir les détails ou réinitialiser les pauses.`;

  return {
    content: message,
    providerId: 'retry_queue',
    providerName: 'File de reprise (Plan B)',
    modelUsed: 'attente',
    latencyMs: 0,
    fallbackCount,
    attempts,
    sources: [],
    fallbackMode: 'queued',
    queuedId,
  };
}

async function fetchOpenRouterFreeCatalog(forceRefresh = false): Promise<{
  models: OpenRouterFreeModel[];
  cached: boolean;
  fetchedAt: string;
}> {
  const tenMin = 10 * 60 * 1000;
  if (!forceRefresh && cachedOpenRouterModels.models.length > 0 && Date.now() - cachedOpenRouterModels.fetchedAt < tenMin) {
    return {
      models: cachedOpenRouterModels.models,
      cached: true,
      fetchedAt: new Date(cachedOpenRouterModels.fetchedAt).toISOString(),
    };
  }

  const fallbackDefaults: OpenRouterFreeModel[] = [
    {
      id: 'openrouter/free',
      name: 'OpenRouter Free Auto-Router',
      contextLength: 131072,
      modality: 'text+image->text',
      description: 'Sélectionne automatiquement le meilleur modèle gratuit disponible sans erreur 429.',
    },
    {
      id: 'meta-llama/llama-3.3-70b-instruct:free',
      name: 'Meta Llama 3.3 70B Instruct (free)',
      contextLength: 131072,
      modality: 'text->text',
      description: 'Modèle généraliste et multilingue performant sur le palier gratuit.',
    },
    {
      id: 'qwen/qwen3-coder:free',
      name: 'Qwen 3 Coder (free)',
      contextLength: 131072,
      modality: 'text->text',
      description: 'Optimisé pour la génération et le débogage de code.',
    },
    {
      id: 'deepseek/deepseek-r1-0528:free',
      name: 'DeepSeek R1 (free)',
      contextLength: 64000,
      modality: 'text->text',
      description: 'Raisonnement étape par étape et logique avancée.',
    },
    {
      id: 'mistralai/mistral-small-3.1-24b-instruct:free',
      name: 'Mistral Small 3.1 24B (free)',
      contextLength: 96000,
      modality: 'text+image->text',
      description: 'Fluide en français, rapide et multimodal.',
    },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = (await resp.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        context_length?: number;
        description?: string;
        pricing?: { prompt?: string; completion?: string };
        architecture?: { modality?: string };
      }>;
    };
    const rows = Array.isArray(payload.data) ? payload.data : [];
    const freeList: OpenRouterFreeModel[] = [];
    for (const item of rows) {
      if (!item.id) continue;
      const pPrompt = Number(item.pricing?.prompt ?? '1');
      const pComp = Number(item.pricing?.completion ?? '1');
      const isFree = item.id === 'openrouter/free' || item.id.endsWith(':free') || (pPrompt === 0 && pComp === 0);
      if (!isFree) continue;
      freeList.push({
        id: item.id,
        name: (item.name || item.id).slice(0, 100),
        contextLength: Number(item.context_length || 32768),
        modality: item.architecture?.modality || 'text->text',
        description: (item.description || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      });
    }
    if (!freeList.some((m) => m.id === 'openrouter/free')) {
      freeList.unshift(fallbackDefaults[0]);
    }
    freeList.sort((a, b) => {
      if (a.id === 'openrouter/free') return -1;
      if (b.id === 'openrouter/free') return 1;
      return b.contextLength - a.contextLength;
    });

    cachedOpenRouterModels = {
      fetchedAt: Date.now(),
      models: freeList.length > 0 ? freeList : fallbackDefaults,
    };
    return {
      models: cachedOpenRouterModels.models,
      cached: false,
      fetchedAt: new Date(cachedOpenRouterModels.fetchedAt).toISOString(),
    };
  } catch {
    return {
      models: cachedOpenRouterModels.models.length > 0 ? cachedOpenRouterModels.models : fallbackDefaults,
      cached: true,
      fetchedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

const ALLOWED_CODE_ROOTS: Record<string, string> = {
  'python-router': path.resolve(__dirname, 'python-router'),
  'kotlin-kevin-ia': path.resolve(__dirname, 'kotlin-kevin-ia'),
};

function listFilesRecursive(rootKey: string, rootDir: string, currentDir: string, out: string[]) {
  if (!fs.existsSync(currentDir)) return;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__' || entry.name === 'build' || entry.name === '.gradle') {
      continue;
    }
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(rootKey, rootDir, full, out);
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      out.push(`${rootKey}/${rel}`);
    }
  }
}

function buildSystemPrompt(mode: ChatMode): string {
  const base =
    "Tu es Kevin IA, un assistant d'intelligence artificielle senior, clair, rigoureux et bienveillant. Réponds en français naturel (sauf si l'utilisateur demande une autre langue). Structure tes réponses avec du Markdown propre et concis.";
  switch (mode) {
    case 'code':
      return `${base} Tu agis en architecte logiciel senior (Kotlin, Python, TypeScript, React, SQL). Fournis du code propre, sécurisé, prêt à l'emploi, avec les commandes utiles.`;
    case 'vision':
      return `${base} Analyse précisément les images ou images-clés vidéo fournies : éléments visibles, texte lisible, anomalies éventuelles et recommandations concrètes.`;
    case 'reasoning':
      return `${base} Décompose les problèmes complexes étape par étape, vérifie tes hypothèses et donne une conclusion actionnable.`;
    case 'search':
      return `${base} Appuie-toi sur les résultats de recherche Web fournis pour donner des faits à jour, sourcés et précis.`;
    default:
      return base;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '15mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // === Health ===
  app.get('/api/health', (_req: Request, res: Response) => {
    const activeCount = PROVIDERS.filter((p) => getProviderKeys(p).length > 0).length;
    res.json({
      status: 'ok',
      app: 'Kevin IA',
      tier: 'free-only',
      configuredProviders: activeCount,
      totalProviders: PROVIDERS.length,
      pythonRouterConnected: Boolean((process.env.PYTHON_ROUTER_URL || '').trim()),
      timestamp: new Date().toISOString(),
    });
  });

  // === Router Status ===
  app.get('/api/router/status', (_req: Request, res: Response) => {
    const now = Date.now();
    const providers = PROVIDERS.map((p, index) => {
      const keys = getProviderKeys(p);
      const state = providerStates.get(p.id)!;
      const cooldownRemainingSec = state.cooldownUntil > now ? Math.ceil((state.cooldownUntil - now) / 1000) : 0;
      const totalCalls = state.successCount + state.failureCount;
      const avgLatencyMs = state.successCount > 0 ? Math.round(state.totalLatencyMs / state.successCount) : null;
      const status: 'ready' | 'cooldown' | 'unconfigured' =
        keys.length === 0 ? 'unconfigured' : cooldownRemainingSec > 0 ? 'cooldown' : 'ready';
      return {
        priority: index + 1,
        id: p.id,
        name: p.name,
        kind: p.kind,
        defaultModel: p.defaultModel,
        supportsVision: p.supportsVision,
        supportsSearch: p.supportsSearch,
        keyCount: keys.length,
        envHint: p.multiEnvKey ? `${p.envKeys[0]} / ${p.multiEnvKey}` : p.envKeys[0],
        freeTierNote: p.freeTierNote,
        signupUrl: p.signupUrl,
        status,
        cooldownRemainingSec,
        successCount: state.successCount,
        failureCount: state.failureCount,
        fallbackTriggeredCount: state.fallbackTriggeredCount,
        successRate: totalCalls > 0 ? Math.round((state.successCount / totalCalls) * 100) : null,
        avgLatencyMs,
        lastLatencyMs: state.lastLatencyMs,
        lastStatus: state.lastStatus,
        lastError: state.lastError,
        lastUsedAt: state.lastUsedAt,
      };
    });

    const totalSuccess = providers.reduce((s, p) => s + p.successCount, 0);
    const totalFailures = providers.reduce((s, p) => s + p.failureCount, 0);
    const totalFallbacks = providers.reduce((s, p) => s + p.fallbackTriggeredCount, 0);
    const totalKeys = providers.reduce((s, p) => s + p.keyCount, 0);

    res.json({
      providers,
      summary: {
        configuredProviders: providers.filter((p) => p.keyCount > 0).length,
        readyProviders: providers.filter((p) => p.status === 'ready').length,
        cooldownProviders: providers.filter((p) => p.status === 'cooldown').length,
        totalKeys,
        totalSuccess,
        totalFailures,
        totalFallbacks,
        globalSuccessRate:
          totalSuccess + totalFailures > 0 ? Math.round((totalSuccess / (totalSuccess + totalFailures)) * 100) : 100,
        cacheSize: responseCache.size,
        retryQueueSize: retryQueue.length,
        timeoutMs: TIMEOUT_MS,
        pythonRouterConfigured: Boolean((process.env.PYTHON_ROUTER_URL || '').trim()),
      },
    });
  });

  // === OpenRouter live :free catalog ===
  app.get('/api/router/openrouter-free', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const data = await fetchOpenRouterFreeCatalog(force);
    res.json({
      count: data.models.length,
      cached: data.cached,
      fetchedAt: data.fetchedAt,
      models: data.models,
    });
  });

  // === Routing Logs & Retry Queue ===
  app.get('/api/router/logs', (_req: Request, res: Response) => {
    res.json({
      logs: routeLogs.slice(0, 120),
      retryQueue: retryQueue.slice(0, 30),
    });
  });

  // === Reset Circuit Breakers ===
  app.post('/api/router/reset-breakers', (_req: Request, res: Response) => {
    let resetCount = 0;
    for (const [, state] of providerStates) {
      if (state.cooldownUntil > Date.now()) resetCount += 1;
      state.cooldownUntil = 0;
      state.lastError = null;
    }
    res.json({ ok: true, resetCount });
  });

  // === Test Live Fallback (with optional simulated 429 / 503 / timeout) ===
  app.post('/api/router/test-fallback', async (req: Request, res: Response) => {
    const faultRaw = String(req.body?.simulateFault || '429');
    const simulateFault: '429' | '503' | 'timeout' | null =
      faultRaw === '429' || faultRaw === '503' || faultRaw === 'timeout' ? faultRaw : null;

    const result = await routeChatRequest({
      messages: [
        {
          role: 'user',
          content: 'Réponds en une seule phrase courte en français pour confirmer que le routeur résilient Kevin IA répond.',
        },
      ],
      systemPrompt: 'Tu es Kevin IA. Réponds brièvement en français.',
      mode: 'general',
      simulateFault,
      skipCache: true,
    });
    res.json(result);
  });

  // === Real Auto-Benchmark (4 timed probes) ===
  app.post('/api/router/benchmark', async (_req: Request, res: Response) => {
    const probes: Array<{ id: string; label: string; mode: ChatMode; prompt: string; check: (txt: string) => number }> = [
      {
        id: 'logic',
        label: 'Logique & calcul',
        mode: 'reasoning',
        prompt: 'Si 3 serveurs traitent 120 requêtes en 4 secondes, combien de requêtes 5 serveurs traitent-ils en 6 secondes ? Donne le nombre exact et une explication en 2 lignes.',
        check: (txt) => (txt.includes('300') ? 100 : txt.length > 20 ? 60 : 20),
      },
      {
        id: 'code',
        label: 'Génération de code',
        mode: 'code',
        prompt: 'Écris une fonction Python concise `is_palindrome(s: str) -> bool` ignorant majuscules et espaces.',
        check: (txt) => (txt.includes('def is_palindrome') && txt.includes('return') ? 100 : txt.length > 30 ? 65 : 20),
      },
      {
        id: 'french',
        label: 'Synthèse éditoriale',
        mode: 'general',
        prompt: 'Résume en 3 puces claires l’intérêt d’un routeur LLM multi-fournisseurs avec bascule automatique.',
        check: (txt) => (txt.length >= 80 ? 95 : txt.length >= 30 ? 70 : 25),
      },
    ];

    const results = [];
    for (const probe of probes) {
      const r = await routeChatRequest({
        messages: [{ role: 'user', content: probe.prompt }],
        systemPrompt: buildSystemPrompt(probe.mode),
        mode: probe.mode,
        skipCache: true,
      });
      const qualityScore = r.fallbackMode === 'queued' ? 0 : probe.check(r.content);
      const speedBonus = r.fallbackMode === 'queued' ? 0 : r.latencyMs < 2500 ? 100 : r.latencyMs < 6000 ? 80 : 60;
      results.push({
        id: probe.id,
        label: probe.label,
        providerName: r.providerName,
        modelUsed: r.modelUsed,
        latencyMs: r.latencyMs,
        fallbackCount: r.fallbackCount,
        qualityScore,
        speedScore: speedBonus,
        passed: qualityScore >= 70,
        excerpt: r.content.slice(0, 160),
      });
    }

    const avgQuality = Math.round(results.reduce((s, r) => s + r.qualityScore, 0) / results.length);
    const avgLatencyMs = Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / results.length);
    const overallScore = Math.round(
      results.reduce((s, r) => s + r.qualityScore * 0.75 + r.speedScore * 0.25, 0) / results.length
    );

    res.json({
      ranAt: new Date().toISOString(),
      overallScore,
      avgQuality,
      avgLatencyMs,
      results,
    });
  });

  // === Multimodal Chat ===
  app.post('/api/chat', async (req: Request, res: Response) => {
    const rawMessages: unknown[] = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const modeRaw = String(req.body?.mode || 'general');
    const mode: ChatMode = ['general', 'code', 'vision', 'reasoning', 'search'].includes(modeRaw)
      ? (modeRaw as ChatMode)
      : 'general';
    const useWebSearch = Boolean(req.body?.useWebSearch) || mode === 'search';
    const preferredModel = typeof req.body?.preferredModel === 'string' ? req.body.preferredModel.slice(0, 120) : undefined;

    const messages: IncomingMessage[] = rawMessages
      .slice(-20)
      .filter((m: unknown): m is { role: string; content: string } => {
        return Boolean(m && typeof m === 'object' && typeof (m as { content?: unknown }).content === 'string');
      })
      .map(
        (m: { role: string; content: string }): IncomingMessage => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content.trim().slice(0, 24000),
        })
      )
      .filter((m: IncomingMessage) => m.content.length > 0);

    if (messages.length === 0) {
      res.status(400).json({ error: 'Le message ne peut pas être vide.' });
      return;
    }

    const rawAttachments: unknown[] = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
    const attachments: IncomingAttachment[] = rawAttachments
      .slice(0, 4)
      .filter(
        (a: unknown): a is IncomingAttachment =>
          Boolean(
            a &&
              typeof a === 'object' &&
              typeof (a as IncomingAttachment).dataBase64 === 'string' &&
              typeof (a as IncomingAttachment).mimeType === 'string'
          )
      )
      .map(
        (a: IncomingAttachment): IncomingAttachment => ({
          kind: a.kind === 'video' ? 'video' : 'image',
          name: String(a.name || 'media').slice(0, 120),
          mimeType: a.mimeType.startsWith('image/') ? a.mimeType : 'image/jpeg',
          dataBase64: a.dataBase64.replace(/^data:[^;]+;base64,/, '').slice(0, 6_000_000),
        })
      );

    const result = await routeChatRequest({
      messages,
      systemPrompt: buildSystemPrompt(attachments.length > 0 && mode === 'general' ? 'vision' : mode),
      mode,
      attachments,
      useWebSearch,
      preferredModel,
    });

    res.json(result);
  });

  // === App Builder Code Generation ===
  app.post('/api/builder/generate', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 4000) : '';
    const existingCode = typeof req.body?.existingCode === 'string' ? req.body.existingCode.slice(0, 160000) : '';
    const consoleErrors = Array.isArray(req.body?.consoleErrors)
      ? req.body.consoleErrors.slice(0, 10).map((e: unknown) => String(e).slice(0, 300))
      : [];

    if (!prompt && consoleErrors.length === 0) {
      res.status(400).json({ error: 'Décrivez l’application à créer ou modifier.' });
      return;
    }

    const systemPrompt = `Tu es un ingénieur frontend senior spécialisé dans la création de mini-applications web autonomes, élégantes et 100% fonctionnelles en un seul fichier HTML5 (CSS + JS vanilla inclus, sans dépendance externe cassée).
Contraintes impératives :
- Retourne UNIQUEMENT un objet JSON valide (sans texte avant ni après) au format :
  {"title": "Titre court en français", "notes": "1-2 phrases expliquant les choix", "htmlCode": "<!doctype html>...</html>"}
- Interface soignée, moderne, responsive mobile/desktop, typographie lisible, contrastes élevés, boutons et interactions réellement fonctionnels en JavaScript.
- N'utilise jamais alert(), confirm() ou prompt().
- Tout le texte de l'interface est en français.`;

    const userPrompt = existingCode
      ? `Voici le code HTML actuel de l'application :\n\`\`\`html\n${existingCode.slice(0, 40000)}\n\`\`\`\n\n${
          consoleErrors.length > 0
            ? `Erreurs capturées dans l'aperçu sandbox :\n- ${consoleErrors.join('\n- ')}\n\nCorrige ces erreurs proprement.`
            : ''
        }\n${prompt ? `Demande de modification : ${prompt}` : ''}`
      : `Crée une application web autonome complète, soignée et interactive correspondant à : ${prompt}`;

    const route = await routeChatRequest({
      messages: [{ role: 'user', content: userPrompt }],
      systemPrompt,
      mode: 'code',
      skipCache: true,
    });

    if (route.fallbackMode === 'queued') {
      res.json({
        title: 'Génération en attente',
        notes: route.content,
        htmlCode: existingCode || '',
        routeMeta: route,
        queued: true,
      });
      return;
    }

    const parsed = safeParseJson<{ title?: string; notes?: string; htmlCode?: string }>(route.content);
    let htmlCode = parsed?.htmlCode || '';
    if (!htmlCode) {
      const htmlFence = route.content.match(/```html\s*([\s\S]*?)```/i);
      if (htmlFence?.[1]) {
        htmlCode = htmlFence[1].trim();
      } else if (route.content.includes('<!doctype html') || route.content.includes('<html')) {
        htmlCode = route.content;
      }
    }

    if (!htmlCode || !htmlCode.includes('<')) {
      htmlCode = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Prototype Kevin IA</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 2rem; background: #faf9f6; color: #161614; }
  .card { max-width: 640px; margin: 2rem auto; background: #fff; border: 1px solid #e4e1d8; border-radius: 12px; padding: 2rem; }
  h1 { margin-top: 0; font-size: 1.5rem; }
  p { color: #52514b; line-height: 1.6; }
</style>
</head>
<body>
  <div class="card">
    <h1>Prototype généré</h1>
    <p>Le modèle a renvoyé une réponse textuelle non structurée. Reformulez ou relancez la génération.</p>
  </div>
</body>
</html>`;
    }

    res.json({
      title: (parsed?.title || prompt.slice(0, 60) || 'Application Kevin IA').slice(0, 120),
      notes: (parsed?.notes || 'Application générée et prête pour le test dans l’aperçu isolé.').slice(0, 500),
      htmlCode,
      routeMeta: {
        providerName: route.providerName,
        modelUsed: route.modelUsed,
        latencyMs: route.latencyMs,
        fallbackCount: route.fallbackCount,
      },
      queued: false,
    });
  });

  // === 100% Free Image Generation Cascade ===
  app.post('/api/media/image', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 1000) : '';
    const aspectRatioRaw = String(req.body?.aspectRatio || '1:1');
    const aspectRatio = ['1:1', '4:3', '16:9', '9:16'].includes(aspectRatioRaw) ? aspectRatioRaw : '1:1';
    const style = typeof req.body?.style === 'string' ? req.body.style.trim().slice(0, 80) : 'Éditorial moderne';
    const enhance = req.body?.enhance !== false;

    if (!prompt) {
      res.status(400).json({ error: 'Entrez une description pour générer une image.' });
      return;
    }

    const dims: Record<string, { w: number; h: number }> = {
      '1:1': { w: 1024, h: 1024 },
      '4:3': { w: 1024, h: 768 },
      '16:9': { w: 1280, h: 720 },
      '9:16': { w: 720, h: 1280 },
    };
    const { w, h } = dims[aspectRatio];

    let enhancedPrompt = `${prompt}, ${style}, high detail, clean composition, natural lighting`;
    if (enhance) {
      const enh = await routeChatRequest({
        messages: [
          {
            role: 'user',
            content: `Transforme cette idée d'image en un prompt visuel détaillé en anglais (1 seule phrase, max 45 mots, sans guillemets) dans le style "${style}" : ${prompt}`,
          },
        ],
        systemPrompt: 'You are an art director. Output only one concise English image generation prompt, no preamble.',
        mode: 'general',
      });
      if (enh.fallbackMode === 'live' && enh.content.length > 10 && enh.content.length < 400) {
        enhancedPrompt = enh.content.replace(/^["']|["']$/g, '').trim();
      }
    }

    const attempts: Array<{ provider: string; status: string }> = [];

    // 1. Hugging Face Free Inference (if HF_API_TOKEN configured)
    const hfToken = (process.env.HF_API_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
    if (hfToken) {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 22_000);
      try {
        const resp = await fetch('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hfToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            inputs: enhancedPrompt,
            parameters: { width: w, height: h },
          }),
          signal: ctrl.signal,
        });
        if (resp.ok) {
          const contentType = resp.headers.get('content-type') || 'image/jpeg';
          if (contentType.startsWith('image/')) {
            const buf = Buffer.from(await resp.arrayBuffer());
            const latencyMs = Date.now() - t0;
            pushLog({
              event: 'media',
              providerId: 'hf_flux_free',
              providerName: 'Hugging Face FLUX.1-schnell',
              model: 'black-forest-labs/FLUX.1-schnell',
              httpStatus: 200,
              latencyMs,
              reason: 'Image générée (palier gratuit HF)',
              mode: 'image',
            });
            res.json({
              kind: 'raster',
              mimeType: contentType,
              dataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
              enhancedPrompt,
              aspectRatio,
              providerUsed: 'Hugging Face FLUX.1-schnell (gratuit)',
              latencyMs,
              attempts,
            });
            return;
          }
        }
        attempts.push({ provider: 'Hugging Face FLUX', status: `HTTP ${resp.status}` });
      } catch {
        attempts.push({ provider: 'Hugging Face FLUX', status: 'Timeout / réseau' });
      } finally {
        clearTimeout(timer);
      }
    }

    // 2. Pollinations.ai free endpoint (server-side proxied)
    {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16_000);
      try {
        const seed = crypto.randomInt(1, 999999);
        const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
        const resp = await fetch(url, {
          headers: { Accept: 'image/*', 'User-Agent': 'KevinIAStudio/1.0' },
          signal: ctrl.signal,
        });
        const ct = resp.headers.get('content-type') || '';
        if (resp.ok && ct.startsWith('image/')) {
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length > 4096) {
            const latencyMs = Date.now() - t0;
            pushLog({
              event: 'media',
              providerId: 'pollinations_free',
              providerName: 'Pollinations Free',
              model: 'flux-free',
              httpStatus: 200,
              latencyMs,
              reason: 'Image générée gratuitement (sans clé)',
              mode: 'image',
            });
            res.json({
              kind: 'raster',
              mimeType: ct.split(';')[0],
              dataUrl: `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`,
              enhancedPrompt,
              aspectRatio,
              providerUsed: 'Pollinations.ai (gratuit illimité)',
              latencyMs,
              attempts,
            });
            return;
          }
        }
        attempts.push({ provider: 'Pollinations.ai', status: `HTTP ${resp.status}` });
      } catch {
        attempts.push({ provider: 'Pollinations.ai', status: 'Indisponible / timeout' });
      } finally {
        clearTimeout(timer);
      }
    }

    // 3. Free AI-crafted Editorial SVG via Resilient LLM Router (guaranteed unlimited & crisp)
    const tSvg = Date.now();
    const svgRoute = await routeChatRequest({
      messages: [
        {
          role: 'user',
          content: `Crée une illustration vectorielle SVG artistique, riche et soignée (dégradés, ombres douces, formes géométriques et organiques superposées, style "${style}") représentant : "${prompt}". Dimensions exactes : viewBox="0 0 ${w} ${h}". Zéro <script>, zéro URL externe, zéro texte parasite. Retourne uniquement la balise <svg>...</svg>.`,
        },
      ],
      systemPrompt: 'Tu es un illustrateur vectoriel SVG expert. Retourne exclusivement un code <svg> valide, esthétique et auto-contenu.',
      mode: 'code',
      skipCache: true,
    });

    const sanitized = svgRoute.fallbackMode === 'live' ? sanitizeSvg(svgRoute.content) : null;
    const finalSvg = sanitized || generateProceduralEditorialSvg(prompt, aspectRatio);
    const providerUsed = sanitized
      ? `${svgRoute.providerName} · Atelier Vectoriel SVG (gratuit)`
      : 'Atelier Vectoriel Local Kevin IA (gratuit illimité)';
    const latencyMs = Date.now() - tSvg;

    pushLog({
      event: 'media',
      providerId: sanitized ? svgRoute.providerId : 'local_svg',
      providerName: providerUsed,
      model: sanitized ? svgRoute.modelUsed : 'procedural-svg-v1',
      httpStatus: 200,
      latencyMs,
      reason: 'Fallback vectoriel gratuit illimité (export SVG/PNG)',
      mode: 'image',
    });

    res.json({
      kind: 'svg',
      mimeType: 'image/svg+xml',
      svgCode: finalSvg,
      dataUrl: `data:image/svg+xml;base64,${Buffer.from(finalSvg, 'utf-8').toString('base64')}`,
      enhancedPrompt,
      aspectRatio,
      providerUsed,
      latencyMs,
      attempts,
    });
  });

  // === Free Unlimited Motion Video Storyboard ===
  app.post('/api/media/storyboard', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 1200) : '';
    const aspectRatioRaw = String(req.body?.aspectRatio || '16:9');
    const aspectRatio = ['16:9', '9:16', '1:1'].includes(aspectRatioRaw) ? aspectRatioRaw : '16:9';
    const sceneCount = Math.min(6, Math.max(3, Number(req.body?.sceneCount || 4)));

    if (!prompt) {
      res.status(400).json({ error: 'Décrivez la vidéo motion design à générer.' });
      return;
    }

    const systemPrompt = `Tu es réalisateur motion design. Génère un storyboard JSON de ${sceneCount} scènes dynamiques en français pour un moteur vidéo Canvas HTML5.
Retourne UNIQUEMENT un objet JSON valide :
{
  "title": "Titre court",
  "voiceoverScript": "Script complet de narration en français",
  "scenes": [
    {
      "kicker": "ÉTAPE 01",
      "headline": "Titre percutant max 6 mots",
      "subtitle": "Sous-titre clair max 14 mots",
      "bgHex": "#111317",
      "accentHex": "#60A5FA",
      "textHex": "#F3F2EE",
      "motion": "orbit" | "waves" | "grid" | "prism" | "bars",
      "durationSec": 3.2
    }
  ]
}
Assure un contraste élevé entre bgHex et textHex.`;

    const route = await routeChatRequest({
      messages: [{ role: 'user', content: `Sujet de la vidéo (${aspectRatio}) : ${prompt}` }],
      systemPrompt,
      mode: 'general',
      skipCache: true,
    });

    interface SceneSpec {
      kicker: string;
      headline: string;
      subtitle: string;
      bgHex: string;
      accentHex: string;
      textHex: string;
      motion: 'orbit' | 'waves' | 'grid' | 'prism' | 'bars';
      durationSec: number;
    }

    const parsed = safeParseJson<{ title?: string; voiceoverScript?: string; scenes?: SceneSpec[] }>(route.content);
    const validMotions = new Set(['orbit', 'waves', 'grid', 'prism', 'bars']);
    const defaultPalettes: Array<[string, string, string, SceneSpec['motion']]> = [
      ['#101216', '#60A5FA', '#F3F2EE', 'orbit'],
      ['#F6F4EF', '#1D4ED8', '#161614', 'grid'],
      ['#131A1D', '#34D399', '#F0F5F4', 'waves'],
      ['#18151A', '#F59E0B', '#F7F4EE', 'prism'],
    ];

    const rawScenes = Array.isArray(parsed?.scenes) && parsed.scenes.length >= 2 ? parsed.scenes : null;
    const scenes: SceneSpec[] = rawScenes
      ? rawScenes.slice(0, 6).map((s, idx) => {
          const [defBg, defAcc, defTxt, defMot] = defaultPalettes[idx % defaultPalettes.length];
          return {
            kicker: String(s.kicker || `SCÈNE 0${idx + 1}`).slice(0, 32),
            headline: String(s.headline || prompt.slice(0, 42)).slice(0, 64),
            subtitle: String(s.subtitle || 'Animation générée par Kevin IA Motion Studio.').slice(0, 120),
            bgHex: /^#[0-9a-fA-F]{6}$/.test(String(s.bgHex)) ? s.bgHex : defBg,
            accentHex: /^#[0-9a-fA-F]{6}$/.test(String(s.accentHex)) ? s.accentHex : defAcc,
            textHex: /^#[0-9a-fA-F]{6}$/.test(String(s.textHex)) ? s.textHex : defTxt,
            motion: validMotions.has(s.motion) ? s.motion : defMot,
            durationSec: Math.min(6, Math.max(2, Number(s.durationSec) || 3.2)),
          };
        })
      : [
          {
            kicker: 'INTRODUCTION',
            headline: prompt.slice(0, 44),
            subtitle: 'Une nouvelle approche conçue avec Kevin IA.',
            bgHex: '#101216',
            accentHex: '#60A5FA',
            textHex: '#F3F2EE',
            motion: 'orbit',
            durationSec: 3.2,
          },
          {
            kicker: 'CONSTAT',
            headline: 'Gagnez en vitesse et clarté',
            subtitle: 'Automatisez la création sans sacrifier la qualité.',
            bgHex: '#F6F4EF',
            accentHex: '#1D4ED8',
            textHex: '#161614',
            motion: 'grid',
            durationSec: 3.2,
          },
          {
            kicker: 'SOLUTION',
            headline: 'Résilience multi-modèles',
            subtitle: 'Bascule automatique gratuite, rendu instantané.',
            bgHex: '#131A1D',
            accentHex: '#34D399',
            textHex: '#F0F5F4',
            motion: 'waves',
            durationSec: 3.2,
          },
          {
            kicker: 'ACTION',
            headline: 'Passez à l’étape suivante',
            subtitle: 'Exportez et partagez votre vidéo dès maintenant.',
            bgHex: '#18151A',
            accentHex: '#F59E0B',
            textHex: '#F7F4EE',
            motion: 'prism',
            durationSec: 3.2,
          },
        ];

    res.json({
      title: String(parsed?.title || prompt.slice(0, 60)).slice(0, 100),
      aspectRatio,
      voiceoverScript: String(
        parsed?.voiceoverScript || scenes.map((s, i) => `Scène ${i + 1} — ${s.headline}. ${s.subtitle}`).join('\n')
      ).slice(0, 2500),
      scenes,
      providerUsed:
        route.fallbackMode === 'live'
          ? `${route.providerName} · Motion Canvas WebM`
          : 'Moteur Motion Canvas Local (gratuit illimité)',
      latencyMs: route.latencyMs,
    });
  });

  // === Monetization & Social Post Generator ===
  app.post('/api/monetization/generate', async (req: Request, res: Response) => {
    const networkRaw = String(req.body?.network || 'LinkedIn');
    const network = ['LinkedIn', 'X', 'TikTok', 'Instagram', 'YouTube Shorts', 'Produit'].includes(networkRaw)
      ? networkRaw
      : 'LinkedIn';
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 1200) : '';
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim().slice(0, 200) : 'Notoriété et conversion';
    const profile = (req.body?.profile && typeof req.body.profile === 'object' ? req.body.profile : {}) as Record<
      string,
      unknown
    >;

    if (!topic) {
      res.status(400).json({ error: 'Indiquez un sujet ou une offre à rédiger.' });
      return;
    }

    const brandContext = [
      profile.brandName ? `Marque : ${String(profile.brandName).slice(0, 100)}` : '',
      profile.niche ? `Niche : ${String(profile.niche).slice(0, 120)}` : '',
      profile.targetAudience ? `Audience cible : ${String(profile.targetAudience).slice(0, 180)}` : '',
      profile.bio ? `Positionnement : ${String(profile.bio).slice(0, 400)}` : '',
      profile.affiliateUrl ? `Lien affiliation : ${String(profile.affiliateUrl).slice(0, 240)}` : '',
      profile.paymentLink ? `Lien de paiement / offre : ${String(profile.paymentLink).slice(0, 240)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const systemPrompt = `Tu es stratège marketing digital et expert en monétisation éthique par l'IA.
Retourne UNIQUEMENT un objet JSON valide au format :
{
  "title": "Titre éditorial court",
  "content": "Texte complet prêt à copier/publier en français (avec accroche, corps structuré et appel à l'action authentique)",
  "hashtags": "#ia #business #creation"
}
Aucune promesse irréaliste ni spam. Adapte strictement le format et la longueur au canal "${network}".`;

    const userPrompt = `Canal : ${network}\nObjectif : ${goal}\nSujet : ${topic}\n${
      brandContext ? `\nProfil créateur à intégrer naturellement :\n${brandContext}` : ''
    }`;

    const route = await routeChatRequest({
      messages: [{ role: 'user', content: userPrompt }],
      systemPrompt,
      mode: 'general',
      skipCache: true,
    });

    const parsed = safeParseJson<{ title?: string; content?: string; hashtags?: string }>(route.content);
    res.json({
      title: String(parsed?.title || `${network} — ${topic.slice(0, 50)}`).slice(0, 150),
      content: String(parsed?.content || route.content).slice(0, 7800),
      hashtags: String(parsed?.hashtags || '#KevinIA #IntelligenceArtificielle #Productivite').slice(0, 380),
      providerName: route.providerName,
      modelUsed: route.modelUsed,
      latencyMs: route.latencyMs,
      queued: route.fallbackMode === 'queued',
    });
  });

  // === Safe Source Explorer (/python-router & /kotlin-kevin-ia) ===
  app.get('/api/project/tree', (_req: Request, res: Response) => {
    const files: string[] = [];
    for (const [key, dir] of Object.entries(ALLOWED_CODE_ROOTS)) {
      listFilesRecursive(key, dir, dir, files);
    }
    files.sort();
    res.json({ files });
  });

  app.get('/api/project/file', (req: Request, res: Response) => {
    const relPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const slashIdx = relPath.indexOf('/');
    if (slashIdx <= 0) {
      res.status(400).json({ error: 'Chemin invalide.' });
      return;
    }
    const rootKey = relPath.slice(0, slashIdx);
    const subPath = relPath.slice(slashIdx + 1);
    const rootDir = ALLOWED_CODE_ROOTS[rootKey];
    if (!rootDir) {
      res.status(403).json({ error: 'Accès interdit.' });
      return;
    }
    const resolved = path.resolve(rootDir, subPath);
    if (!resolved.startsWith(rootDir + path.sep)) {
      res.status(403).json({ error: 'Chemin hors périmètre.' });
      return;
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.status(404).json({ error: 'Fichier introuvable.' });
      return;
    }
    const content = fs.readFileSync(resolved, 'utf-8').slice(0, 120_000);
    res.json({ path: relPath, content });
  });

  // === Vite Middleware (Dev) or Static Dist (Prod) ===
  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Kevin IA] Serveur démarré sur http://localhost:${PORT} (mode 100% gratuit)`);
  });
}

startServer().catch((err) => {
  console.error('[Kevin IA] Échec au démarrage :', err);
  process.exit(1);
});
