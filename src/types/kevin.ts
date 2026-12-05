export type ThemeMode = 'light' | 'dark';

export type WorkspaceTab = 'chat' | 'builder' | 'media' | 'monetization' | 'health';

export type ChatMode = 'general' | 'code' | 'vision' | 'reasoning' | 'search';

export type CurrencyCode = 'EUR' | 'USD' | 'XOF' | 'XAF';

export type SocialNetwork = 'LinkedIn' | 'X' | 'TikTok' | 'Instagram' | 'YouTube Shorts' | 'Produit';

export type SocialPostStatus = 'draft' | 'approved' | 'published';

export type RevenueChannel =
  | 'Affiliation'
  | 'Produit numérique'
  | 'Freelance IA'
  | 'Contenu sponsorisé'
  | 'Micro-SaaS';

export interface UserProfile {
  ownerId: string;
  displayName: string;
  brandName?: string;
  niche?: string;
  bio?: string;
  targetAudience?: string;
  affiliateUrl?: string;
  paymentLink?: string;
  contactEmail?: string;
  theme: ThemeMode;
  monthlyGoal?: number;
  currency?: CurrencyCode;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationDoc {
  id: string;
  ownerId: string;
  title: string;
  mode: ChatMode;
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WebSource {
  title: string;
  url: string;
}

export interface ChatMessageDoc {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentKind: 'none' | 'image' | 'video';
  attachmentName?: string;
  providerUsed?: string;
  modelUsed?: string;
  latencyMs?: number;
  fallbackCount?: number;
  createdAtMs: number;
  localPreviewUrl?: string;
  sources?: WebSource[];
}

export interface AppProjectDoc {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  htmlCode: string;
  version: number;
  providerUsed?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MediaItemDoc {
  id: string;
  ownerId: string;
  kind: 'image' | 'video';
  prompt: string;
  enhancedPrompt?: string;
  aspectRatio: '1:1' | '4:3' | '16:9' | '9:16';
  providerUsed?: string;
  previewUrl?: string;
  scriptText?: string;
  createdAtMs: number;
}

export interface SocialPostDoc {
  id: string;
  ownerId: string;
  network: SocialNetwork;
  title: string;
  content: string;
  hashtags?: string;
  scheduledDate?: string;
  status: SocialPostStatus;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface RevenueEntryDoc {
  id: string;
  ownerId: string;
  label: string;
  channel: RevenueChannel;
  amount: number;
  currency: CurrencyCode;
  entryDate: string;
  createdAtMs: number;
}

export interface ProviderStatusItem {
  priority: number;
  id: string;
  name: string;
  kind: 'gemini' | 'openai_compat' | 'ollama';
  defaultModel: string;
  supportsVision: boolean;
  supportsSearch: boolean;
  keyCount: number;
  envHint: string;
  freeTierNote: string;
  signupUrl: string;
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  successCount: number;
  failureCount: number;
  fallbackTriggeredCount: number;
  successRate: number | null;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  lastStatus: number | null;
  lastError: string | null;
  lastUsedAt: string | null;
}

export interface RouterSummary {
  configuredProviders: number;
  readyProviders: number;
  cooldownProviders: number;
  totalKeys: number;
  totalSuccess: number;
  totalFailures: number;
  totalFallbacks: number;
  globalSuccessRate: number;
  cacheSize: number;
  retryQueueSize: number;
  timeoutMs: number;
  pythonRouterConfigured: boolean;
}

export interface RouteLogEntry {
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

export interface RetryQueueItem {
  id: string;
  createdAt: string;
  mode: ChatMode;
  promptPreview: string;
  reason: string;
  attempts: number;
}

export interface OpenRouterFreeModel {
  id: string;
  name: string;
  contextLength: number;
  modality: string;
  description: string;
}

export interface MotionScene {
  kicker: string;
  headline: string;
  subtitle: string;
  bgHex: string;
  accentHex: string;
  textHex: string;
  motion: 'orbit' | 'waves' | 'grid' | 'prism' | 'bars';
  durationSec: number;
}
