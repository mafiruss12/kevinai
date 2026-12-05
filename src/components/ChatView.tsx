import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, timestampToMs } from '../lib/firebase';
import type { ChatMessageDoc, ChatMode, ConversationDoc, OpenRouterFreeModel, WebSource } from '../types/kevin';
import { isSafeHttpUrl, renderSafeMarkdown } from '../utils/markdown';
import { extractVideoKeyframes, resizeImageFile, type PreparedAttachment } from '../utils/media';

interface ChatViewProps {
  userId: string;
  openRouterModels: OpenRouterFreeModel[];
}

const MODE_OPTIONS: Array<{ id: ChatMode; label: string }> = [
  { id: 'general', label: 'Général' },
  { id: 'code', label: 'Code' },
  { id: 'vision', label: 'Vision' },
  { id: 'reasoning', label: 'Logique' },
  { id: 'search', label: 'Recherche Web' },
];

const STARTER_PROMPTS = [
  {
    title: 'Architecture Kotlin + Python',
    prompt: 'Propose une architecture claire pour connecter une app Android Kotlin Jetpack Compose à un routeur LLM FastAPI Python.',
    mode: 'code' as ChatMode,
  },
  {
    title: 'Plan de monétisation IA',
    prompt: 'Construis un plan d’action réaliste sur 30 jours pour lancer un premier micro-produit numérique assisté par IA.',
    mode: 'reasoning' as ChatMode,
  },
  {
    title: 'Veille OpenRouter gratuit',
    prompt: 'Quels sont les meilleurs modèles LLM open-source gratuits actuels pour le code, le français et le raisonnement ?',
    mode: 'search' as ChatMode,
  },
  {
    title: 'Revue d’interface',
    prompt: 'Explique les 5 règles concrètes pour rendre un écran d’application mobile plus lisible et professionnel.',
    mode: 'general' as ChatMode,
  },
];

export const ChatView: React.FC<ChatViewProps> = ({ userId, openRouterModels }) => {
  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDoc[]>([]);
  const [localSources, setLocalSources] = useState<Record<string, WebSource[]>>({});
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<ChatMode>('general');
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [preferredModel, setPreferredModel] = useState<string>('openrouter/free');
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<PreparedAttachment[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showHistoryMobile, setShowHistoryMobile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  // Subscribe to user's conversations (filtered by ownerId to satisfy security rules without composite index)
  useEffect(() => {
    const colPath = `users/${userId}/conversations`;
    const q = query(collection(db, 'users', userId, 'conversations'), where('ownerId', '==', userId), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ConversationDoc[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || userId),
              title: String(data.title || 'Nouvelle discussion'),
              mode: (data.mode as ChatMode) || 'general',
              messageCount: Number(data.messageCount || 0),
              createdAtMs: timestampToMs(data.createdAt),
              updatedAtMs: timestampToMs(data.updatedAt),
            };
          })
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setConversations(list);
      },
      (err) => {
        console.error('Erreur chargement conversations:', err);
        setErrorBanner('Impossible de synchroniser les conversations Firestore.');
      }
    );
    return () => unsub();
  }, [userId]);

  // Subscribe to messages for active conversation
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'users', userId, 'conversations', activeConvId, 'messages'),
      where('ownerId', '==', userId),
      limit(120)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ChatMessageDoc[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || userId),
              conversationId: String(data.conversationId || activeConvId),
              role: (data.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
              content: String(data.content || ''),
              attachmentKind: (data.attachmentKind as 'none' | 'image' | 'video') || 'none',
              attachmentName: data.attachmentName ? String(data.attachmentName) : undefined,
              providerUsed: data.providerUsed ? String(data.providerUsed) : undefined,
              modelUsed: data.modelUsed ? String(data.modelUsed) : undefined,
              latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
              fallbackCount: typeof data.fallbackCount === 'number' ? data.fallbackCount : undefined,
              createdAtMs: timestampToMs(data.createdAt),
            };
          })
          .sort((a, b) => a.createdAtMs - b.createdAtMs);
        setMessages(list);
      },
      (err) => {
        console.error('Erreur chargement messages:', err);
      }
    );
    return () => unsub();
  }, [userId, activeConvId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const activeConv = useMemo(() => conversations.find((c) => c.id === activeConvId) || null, [conversations, activeConvId]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setErrorBanner(null);
    setExtracting(true);
    try {
      const prepared: PreparedAttachment[] = [];
      for (const file of files.slice(0, 2)) {
        if (file.type.startsWith('image/')) {
          prepared.push(await resizeImageFile(file));
        } else if (file.type.startsWith('video/')) {
          if (file.size > 80 * 1024 * 1024) {
            setErrorBanner('Vidéo trop lourde (limite 80 Mo pour l’extraction locale des images-clés).');
            continue;
          }
          prepared.push(await extractVideoKeyframes(file, 3));
        } else {
          setErrorBanner('Format non pris en charge. Importez une image (PNG, JPG, WebP) ou une vidéo (MP4, WebM).');
        }
      }
      setAttachments((prev) => [...prev, ...prepared].slice(0, 3));
      if (prepared.length > 0 && mode === 'general') {
        setMode('vision');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors du traitement du fichier.');
    } finally {
      setExtracting(false);
    }
  };

  const handleNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setAttachments([]);
    setErrorBanner(null);
    setShowHistoryMobile(false);
  };

  const handleDeleteConv = async (convId: string) => {
    try {
      await deleteDoc(doc(db, 'users', userId, 'conversations', convId));
      if (activeConvId === convId) {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${userId}/conversations/${convId}`);
    }
  };

  const handleSend = async (overrideText?: string, overrideMode?: ChatMode) => {
    const text = (overrideText ?? input).trim();
    const targetMode = overrideMode ?? mode;
    if ((!text && attachments.length === 0) || sending) return;

    const finalPrompt =
      text || (attachments[0]?.kind === 'video' ? 'Analyse cette vidéo et décris ses scènes clés.' : 'Analyse cette image en détail.');

    setErrorBanner(null);
    setSending(true);
    setInput('');
    const currentAttachments = [...attachments];
    setAttachments([]);

    let convId = activeConvId;
    let currentCount = activeConv?.messageCount || 0;

    try {
      if (!convId) {
        const title = finalPrompt.replace(/\s+/g, ' ').slice(0, 64) || 'Nouvelle discussion';
        const convRef = await addDoc(collection(db, 'users', userId, 'conversations'), {
          ownerId: userId,
          title,
          mode: targetMode,
          messageCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        convId = convRef.id;
        setActiveConvId(convId);
      }

      const firstAtt = currentAttachments[0];
      const userPayload: Record<string, unknown> = {
        ownerId: userId,
        conversationId: convId,
        role: 'user',
        content: finalPrompt.slice(0, 31000),
        attachmentKind: firstAtt ? firstAtt.kind : 'none',
        createdAt: serverTimestamp(),
      };
      if (firstAtt?.name) {
        userPayload.attachmentName = firstAtt.name.slice(0, 155);
      }

      const userMsgRef = await addDoc(collection(db, 'users', userId, 'conversations', convId, 'messages'), userPayload);
      if (firstAtt?.previewUrl) {
        setLocalPreviews((prev) => ({ ...prev, [userMsgRef.id]: firstAtt.previewUrl }));
      }
      currentCount += 1;

      // Flatten image frames (including extracted video keyframes)
      const apiAttachments = currentAttachments.flatMap((att) =>
        att.frames.map((frame, i) => ({
          kind: att.kind,
          name: att.kind === 'video' ? `${att.name} (scène ${i + 1})` : att.name,
          mimeType: frame.mimeType,
          dataBase64: frame.dataBase64,
        }))
      );

      const history = [
        ...messages.slice(-12).map((m) => ({ role: m.role, content: m.content })),
        {
          role: 'user' as const,
          content:
            currentAttachments.some((a) => a.kind === 'video')
              ? `${finalPrompt}\n\n[Note système : ${apiAttachments.length} images-clés extraites de la vidéo jointe sont incluses.]`
              : finalPrompt,
        },
      ];

      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history,
          mode: targetMode,
          useWebSearch: useWebSearch || targetMode === 'search',
          preferredModel: preferredModel || undefined,
          attachments: apiAttachments.slice(0, 4),
        }),
      });

      const data = (await resp.json()) as {
        content?: string;
        providerName?: string;
        modelUsed?: string;
        latencyMs?: number;
        fallbackCount?: number;
        sources?: WebSource[];
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(data.error || `Erreur serveur HTTP ${resp.status}`);
      }

      const assistantPayload: Record<string, unknown> = {
        ownerId: userId,
        conversationId: convId,
        role: 'assistant',
        content: (data.content || 'Réponse vide reçue.').slice(0, 31000),
        attachmentKind: 'none',
        providerUsed: String(data.providerName || 'Routeur Kevin IA').slice(0, 118),
        modelUsed: String(data.modelUsed || 'auto').slice(0, 158),
        latencyMs: Math.max(0, Math.min(600000, Math.round(Number(data.latencyMs || 0)))),
        fallbackCount: Math.max(0, Math.min(50, Math.round(Number(data.fallbackCount || 0)))),
        createdAt: serverTimestamp(),
      };

      const aiMsgRef = await addDoc(collection(db, 'users', userId, 'conversations', convId, 'messages'), assistantPayload);
      if (Array.isArray(data.sources) && data.sources.length > 0) {
        setLocalSources((prev) => ({ ...prev, [aiMsgRef.id]: data.sources! }));
      }
      currentCount += 1;

      await updateDoc(doc(db, 'users', userId, 'conversations', convId), {
        messageCount: currentCount,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de l’envoi du message.');
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="h-full flex min-h-0 bg-canvas">
      {/* Conversation list rail (desktop persistent, mobile drawer) */}
      <aside
        className={`${
          showHistoryMobile ? 'fixed inset-y-0 left-0 z-40 flex w-72 shadow-xl' : 'hidden'
        } xl:flex xl:static xl:w-64 xl:shadow-none shrink-0 flex-col border-r border-line bg-surface`}
      >
        <div className="p-3.5 border-b border-line flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-line-strong text-xs font-medium text-ink hover:bg-surface-subtle transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Nouvelle discussion
          </button>
          <button
            type="button"
            onClick={() => setShowHistoryMobile(false)}
            className="xl:hidden p-2 text-ink-muted hover:text-ink"
            aria-label="Fermer l’historique"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {conversations.length === 0 ? (
            <p className="px-3 py-6 text-xs text-ink-subtle leading-relaxed">
              Vos discussions apparaîtront ici et seront synchronisées automatiquement.
            </p>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.id === activeConvId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    isActive ? 'bg-surface-subtle text-ink font-medium' : 'text-ink-muted hover:bg-surface-subtle/60 hover:text-ink'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConvId(conv.id);
                      setMode(conv.mode);
                      setShowHistoryMobile(false);
                    }}
                    className="flex-1 text-left truncate"
                    title={conv.title}
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConv(conv.id)}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-ink-subtle hover:text-err transition-opacity"
                    aria-label="Supprimer la discussion"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main chat pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Compact toolbar */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-line bg-surface/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setShowHistoryMobile(true)}
              className="xl:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 mr-1 rounded-md border border-line text-xs text-ink-muted hover:text-ink"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Historique
            </button>
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setMode(opt.id);
                  if (opt.id === 'search') setUseWebSearch(true);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium transition-colors border-b-2 whitespace-nowrap ${
                  mode === opt.id
                    ? 'border-ink text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="openrouter-model-select">
              Modèle gratuit préféré
            </label>
            <select
              id="openrouter-model-select"
              value={preferredModel}
              onChange={(e) => setPreferredModel(e.target.value)}
              className="max-w-[210px] truncate rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-mono text-ink focus:outline-none focus:border-ink"
            >
              <option value="openrouter/free">auto · openrouter/free</option>
              {openRouterModels
                .filter((m) => m.id !== 'openrouter/free')
                .slice(0, 25)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Messages stream */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto">
            {messages.length === 0 ? (
              <div className="py-10 sm:py-16 space-y-10">
                <div className="space-y-3">
                  <p className="text-xs font-mono text-ink-subtle">CHAT MULTIMODAL · TEXTE · IMAGES · VIDÉOS · WEB</p>
                  <h1 className="font-display text-3xl sm:text-4xl font-normal tracking-tight leading-tight">
                    Sur quoi voulez-vous avancer aujourd’hui ?
                  </h1>
                  <p className="text-sm text-ink-muted max-w-xl leading-relaxed">
                    Chaque requête traverse le routeur gratuit résilient Kevin IA (OpenRouter `:free`, Gemini gratuit,
                    Groq, Cerebras, Mistral) avec bascule automatique sous 15 secondes.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => {
                        setMode(item.mode);
                        if (item.mode === 'search') setUseWebSearch(true);
                        void handleSend(item.prompt, item.mode);
                      }}
                      className="text-left p-4 rounded-xl border border-line bg-surface hover:border-line-strong hover:bg-surface-subtle/40 transition-colors space-y-1.5"
                    >
                      <p className="text-sm font-medium text-ink">{item.title}</p>
                      <p className="text-xs text-ink-muted line-clamp-2 leading-relaxed">{item.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-8">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const preview = localPreviews[msg.id];
                  const sources = localSources[msg.id] || [];
                  return (
                    <article key={msg.id} className={isUser ? 'flex justify-end' : 'space-y-2'}>
                      {isUser ? (
                        <div className="max-w-[85%] rounded-2xl bg-surface-subtle border border-line px-4 py-3 space-y-2.5">
                          {preview && (
                            <img
                              src={preview}
                              alt={msg.attachmentName || 'Média joint'}
                              className="max-h-56 rounded-lg object-cover border border-line"
                            />
                          )}
                          {msg.attachmentKind !== 'none' && !preview && (
                            <p className="text-xs font-mono text-ink-subtle">
                              {msg.attachmentKind === 'video' ? 'Vidéo' : 'Image'} · {msg.attachmentName || 'fichier'}
                            </p>
                          )}
                          <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink">{msg.content}</p>
                        </div>
                      ) : (
                        <div className="space-y-2.5 pb-6 border-b border-line/70">
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-xs text-ink-subtle font-mono tabular-nums truncate">
                              <span className="text-ink font-sans font-semibold mr-2">Kevin IA</span>
                              {msg.providerUsed && <span>{msg.providerUsed}</span>}
                              {msg.modelUsed && <span> · {msg.modelUsed}</span>}
                              {typeof msg.latencyMs === 'number' && msg.latencyMs > 0 && (
                                <span> · {(msg.latencyMs / 1000).toFixed(2)} s</span>
                              )}
                              {typeof msg.fallbackCount === 'number' && msg.fallbackCount > 0 && (
                                <span className="text-warn"> · {msg.fallbackCount} bascule(s)</span>
                              )}
                            </p>
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 text-xs text-ink-subtle hover:text-ink transition-colors shrink-0"
                              aria-label="Copier la réponse"
                            >
                              {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                              {copiedId === msg.id ? 'Copié' : 'Copier'}
                            </button>
                          </div>

                          <div
                            className="kevin-prose"
                            dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(msg.content) }}
                          />

                          {sources.length > 0 && (
                            <div className="pt-2 space-y-1">
                              <p className="text-xs font-medium text-ink-subtle">Sources consultées</p>
                              <div className="flex flex-wrap gap-x-4 gap-y-1">
                                {sources
                                  .filter((s) => isSafeHttpUrl(s.url))
                                  .slice(0, 6)
                                  .map((s) => (
                                    <a
                                      key={s.url}
                                      href={s.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                                    >
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                      <span className="truncate max-w-[220px]">{s.title}</span>
                                    </a>
                                  ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}

                {sending && (
                  <div className="flex items-center gap-2.5 text-xs text-ink-muted py-2">
                    <Loader2 className="w-4 h-4 animate-spin text-accent" />
                    <span>Routage de la requête sur les fournisseurs gratuits…</span>
                  </div>
                )}
              </div>
            )}
            <div ref={endRef} />
          </div>
        </div>

        {/* Composer */}
        <div className="px-4 sm:px-6 pb-4 pt-2 bg-canvas">
          <div className="max-w-3xl mx-auto space-y-2">
            {errorBanner && (
              <div className="flex items-center justify-between gap-2 text-xs text-err border border-err/30 bg-err/5 rounded-lg px-3 py-2">
                <span>{errorBanner}</span>
                <button type="button" onClick={() => setErrorBanner(null)} aria-label="Fermer l’erreur">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="rounded-xl border border-line-strong bg-surface p-3 space-y-2.5 focus-within:border-ink transition-colors">
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="relative flex items-center gap-2 rounded-lg border border-line bg-surface-subtle p-1.5 pr-7"
                    >
                      <img src={att.previewUrl} alt={att.name} className="w-10 h-10 rounded object-cover" />
                      <div className="text-xs min-w-0">
                        <p className="truncate max-w-[140px] font-medium text-ink">{att.name}</p>
                        <p className="text-ink-subtle font-mono text-[11px]">
                          {att.kind === 'video' ? `${att.frames.length} scènes` : 'Image'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                        className="absolute top-1 right-1 p-0.5 text-ink-subtle hover:text-err"
                        aria-label="Retirer la pièce jointe"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Écrivez votre message, collez du code ou importez une image / vidéo…"
                className="w-full resize-none bg-transparent text-sm text-ink placeholder:text-ink-subtle focus:outline-none leading-relaxed max-h-44"
              />

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-line/70">
                <div className="flex items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors"
                  >
                    {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                    <Film className="w-3.5 h-3.5 -ml-0.5 hidden sm:inline" />
                    <span>{extracting ? 'Extraction…' : 'Image / Vidéo'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setUseWebSearch((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      useWebSearch
                        ? 'bg-accent/12 text-accent'
                        : 'text-ink-muted hover:text-ink hover:bg-surface-subtle'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Web {useWebSearch ? 'actif' : 'off'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={sending || (!input.trim() && attachments.length === 0)}
                  onClick={() => void handleSend()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-40 transition-opacity"
                >
                  <span>Envoyer</span>
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
