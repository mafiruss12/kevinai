import React, { useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import {
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Video,
} from 'lucide-react';
import { db, timestampToMs } from '../lib/firebase';
import type { MediaItemDoc, MotionScene } from '../types/kevin';
import { svgToPngBlob } from '../utils/media';

interface MediaStudioViewProps {
  userId: string;
}

const IMAGE_STYLES = ['Éditorial moderne', 'Photographie architecturale', 'Illustration minimaliste', 'Cinématographique', 'Produit studio'];
const IMAGE_RATIOS: Array<'1:1' | '4:3' | '16:9' | '9:16'> = ['1:1', '4:3', '16:9', '9:16'];
const VIDEO_RATIOS: Array<'16:9' | '9:16' | '1:1'> = ['16:9', '9:16', '1:1'];

const DEFAULT_SCENES: MotionScene[] = [
  {
    kicker: 'KEVIN IA · 01',
    headline: 'Votre studio IA complet',
    subtitle: 'Conversations multimodales, code et création visuelle sans limite.',
    bgHex: '#101216',
    accentHex: '#60A5FA',
    textHex: '#F3F2EE',
    motion: 'orbit',
    durationSec: 3.0,
  },
  {
    kicker: 'ROUTAGE · 02',
    headline: 'Bascule 100 % gratuite',
    subtitle: 'OpenRouter, Gemini, Groq, Cerebras et Mistral enchaînés sous 15 s.',
    bgHex: '#F6F4EF',
    accentHex: '#1D4ED8',
    textHex: '#161614',
    motion: 'grid',
    durationSec: 3.0,
  },
  {
    kicker: 'EXPORT · 03',
    headline: 'Vidéo WebM instantanée',
    subtitle: 'Enregistrez et partagez directement sur TikTok, Shorts ou LinkedIn.',
    bgHex: '#131A1D',
    accentHex: '#34D399',
    textHex: '#F0F5F4',
    motion: 'waves',
    durationSec: 3.0,
  },
];

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
) {
  const words = text.split(/\s+/);
  let line = '';
  let currY = y;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, currY);
      line = words[i];
      currY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, currY);
}

function renderMotionFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scenes: MotionScene[],
  elapsedSec: number
) {
  const totalSec = scenes.reduce((s, sc) => s + sc.durationSec, 0) || 1;
  const loopT = elapsedSec % totalSec;

  let acc = 0;
  let sceneIdx = 0;
  let localT = 0;
  for (let i = 0; i < scenes.length; i++) {
    if (loopT >= acc && loopT < acc + scenes[i].durationSec) {
      sceneIdx = i;
      localT = loopT - acc;
      break;
    }
    acc += scenes[i].durationSec;
  }

  const sc = scenes[sceneIdx] || scenes[0];
  const p = Math.min(1, localT / Math.max(0.1, sc.durationSec));
  const easeOut = 1 - Math.pow(1 - Math.min(1, p * 2.2), 3);
  const fadeOut = p > 0.85 ? 1 - (p - 0.85) / 0.15 : 1;
  const alpha = Math.min(1, easeOut) * Math.max(0, fadeOut);

  ctx.fillStyle = sc.bgHex;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = sc.accentHex;
  ctx.fillStyle = sc.accentHex;

  if (sc.motion === 'orbit') {
    const cx = w * 0.72;
    const cy = h * 0.45;
    for (let i = 0; i < 4; i++) {
      const r = Math.min(w, h) * (0.14 + i * 0.09);
      const a = elapsedSec * (0.5 - i * 0.08) * (i % 2 === 0 ? 1 : -1);
      ctx.lineWidth = i === 1 ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a, a + Math.PI * 1.3);
      ctx.stroke();
    }
  } else if (sc.motion === 'waves') {
    for (let k = 0; k < 4; k++) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const y = h * (0.62 + k * 0.06) + Math.sin(x * 0.01 + elapsedSec * 2 + k) * 20;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (sc.motion === 'grid') {
    const step = Math.round(Math.min(w, h) / 8);
    ctx.lineWidth = 1;
    const shift = (elapsedSec * 18) % step;
    for (let x = -step + shift; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  } else if (sc.motion === 'bars') {
    const count = 10;
    const bw = (w * 0.8) / count;
    for (let i = 0; i < count; i++) {
      const bh = h * (0.12 + 0.25 * (0.5 + 0.5 * Math.sin(elapsedSec * 2.2 + i * 0.7)));
      ctx.fillRect(w * 0.1 + i * bw, h - bh - h * 0.12, bw * 0.62, bh);
    }
  } else {
    ctx.translate(w * 0.72, h * 0.45);
    ctx.rotate(elapsedSec * 0.35);
    const sz = Math.min(w, h) * 0.34;
    ctx.lineWidth = 2;
    ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
    ctx.rotate(0.45);
    ctx.strokeRect(-sz * 0.35, -sz * 0.35, sz * 0.7, sz * 0.7);
  }
  ctx.restore();

  // Foreground editorial typography
  const padX = w * 0.09;
  const maxTextW = w * 0.78;
  const slideY = (1 - easeOut) * 26;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = sc.accentHex;
  ctx.font = `600 ${Math.round(Math.min(w, h) * 0.026)}px "JetBrains Mono", monospace`;
  ctx.fillText(sc.kicker.toUpperCase(), padX, h * 0.36 + slideY);

  ctx.fillStyle = sc.textHex;
  const headSize = Math.round(Math.min(w, h) * (w < h ? 0.078 : 0.088));
  ctx.font = `500 ${headSize}px "Fraunces", Georgia, serif`;
  drawWrappedText(ctx, sc.headline, padX, h * 0.48 + slideY, maxTextW, headSize * 1.12);

  ctx.globalAlpha = alpha * 0.78;
  const subSize = Math.round(Math.min(w, h) * 0.036);
  ctx.font = `400 ${subSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  drawWrappedText(ctx, sc.subtitle, padX, h * 0.68 + slideY * 0.7, maxTextW * 0.85, subSize * 1.38);
  ctx.restore();

  // Bottom progress rail + watermark
  ctx.fillStyle = sc.textHex;
  ctx.globalAlpha = 0.18;
  ctx.fillRect(padX, h * 0.89, w - padX * 2, 3);
  ctx.fillStyle = sc.accentHex;
  ctx.globalAlpha = 0.92;
  ctx.fillRect(padX, h * 0.89, (w - padX * 2) * (loopT / totalSec), 3);

  ctx.globalAlpha = 0.55;
  ctx.fillStyle = sc.textHex;
  ctx.font = `500 ${Math.round(Math.min(w, h) * 0.02)}px "JetBrains Mono", monospace`;
  ctx.fillText(`KEVIN IA STUDIO · ${sceneIdx + 1}/${scenes.length}`, padX, h * 0.94);
  ctx.globalAlpha = 1;
}

export const MediaStudioView: React.FC<MediaStudioViewProps> = ({ userId }) => {
  const [studioTab, setStudioTab] = useState<'image' | 'video'>('image');
  const [gallery, setGallery] = useState<MediaItemDoc[]>([]);

  // Image state
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgStyle, setImgStyle] = useState(IMAGE_STYLES[0]);
  const [imgRatio, setImgRatio] = useState<'1:1' | '4:3' | '16:9' | '9:16'>('1:1');
  const [enhancePrompt, setEnhancePrompt] = useState(true);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [imgResult, setImgResult] = useState<{
    kind: 'raster' | 'svg';
    dataUrl: string;
    svgCode?: string;
    enhancedPrompt: string;
    providerUsed: string;
    aspectRatio: '1:1' | '4:3' | '16:9' | '9:16';
    latencyMs: number;
  } | null>(null);

  // Motion video state
  const [vidPrompt, setVidPrompt] = useState('');
  const [vidRatio, setVidRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [vidTitle, setVidTitle] = useState('Présentation Kevin IA');
  const [scenes, setScenes] = useState<MotionScene[]>(DEFAULT_SCENES);
  const [voiceover, setVoiceover] = useState(
    DEFAULT_SCENES.map((s, i) => `Scène ${i + 1} — ${s.headline}. ${s.subtitle}`).join('\n')
  );
  const [vidProvider, setVidProvider] = useState('Moteur Motion Canvas (gratuit illimité)');
  const [vidBusy, setVidBusy] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [recording, setRecording] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedRef = useRef<number>(0);

  useEffect(() => {
    const q = query(collection(db, 'users', userId, 'mediaItems'), where('ownerId', '==', userId), limit(40));
    const unsub = onSnapshot(q, (snap) => {
      const list: MediaItemDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || userId),
            kind: (data.kind === 'video' ? 'video' : 'image') as 'image' | 'video',
            prompt: String(data.prompt || ''),
            enhancedPrompt: data.enhancedPrompt ? String(data.enhancedPrompt) : undefined,
            aspectRatio: (data.aspectRatio as '1:1' | '4:3' | '16:9' | '9:16') || '1:1',
            providerUsed: data.providerUsed ? String(data.providerUsed) : undefined,
            scriptText: data.scriptText ? String(data.scriptText) : undefined,
            createdAtMs: timestampToMs(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      setGallery(list);
    });
    return () => unsub();
  }, [userId]);

  // Live Canvas loop for Motion Video Studio
  useEffect(() => {
    if (studioTab !== 'video') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims = vidRatio === '9:16' ? [540, 960] : vidRatio === '1:1' ? [720, 720] : [960, 540];
    canvas.width = dims[0];
    canvas.height = dims[1];

    let rafId = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playing || recording) {
        elapsedRef.current += dt;
      }
      renderMotionFrame(ctx, canvas.width, canvas.height, scenes, elapsedRef.current);
      rafId = window.requestAnimationFrame(tick);
    };

    renderMotionFrame(ctx, canvas.width, canvas.height, scenes, elapsedRef.current);
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [studioTab, scenes, vidRatio, playing, recording]);

  const handleGenerateImage = async () => {
    if (!imgPrompt.trim() || imgBusy) return;
    setImgBusy(true);
    setImgError(null);
    try {
      const resp = await fetch('/api/media/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: imgPrompt.trim(),
          aspectRatio: imgRatio,
          style: imgStyle,
          enhance: enhancePrompt,
        }),
      });
      const data = (await resp.json()) as {
        kind: 'raster' | 'svg';
        dataUrl: string;
        svgCode?: string;
        enhancedPrompt: string;
        aspectRatio: '1:1' | '4:3' | '16:9' | '9:16';
        providerUsed: string;
        latencyMs: number;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Échec de génération');
      setImgResult(data);

      // Save lightweight metadata (no large base64 strings in Firestore)
      await addDoc(collection(db, 'users', userId, 'mediaItems'), {
        ownerId: userId,
        kind: 'image',
        prompt: imgPrompt.trim().slice(0, 1900),
        enhancedPrompt: (data.enhancedPrompt || '').slice(0, 2900),
        aspectRatio: imgRatio,
        providerUsed: (data.providerUsed || 'Kevin IA').slice(0, 118),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setImgError(err instanceof Error ? err.message : 'Erreur génération image.');
    } finally {
      setImgBusy(false);
    }
  };

  const handleDownloadImage = async (format: 'png' | 'svg') => {
    if (!imgResult) return;
    const baseName = `kevin-ia-${Date.now()}`;
    if (imgResult.kind === 'svg' && imgResult.svgCode) {
      if (format === 'svg') {
        const blob = new Blob([imgResult.svgCode], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${baseName}.svg`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const dims: Record<string, [number, number]> = {
          '1:1': [1024, 1024],
          '4:3': [1024, 768],
          '16:9': [1280, 720],
          '9:16': [720, 1280],
        };
        const [w, h] = dims[imgResult.aspectRatio] || [1024, 1024];
        const png = await svgToPngBlob(imgResult.svgCode, w, h);
        const url = URL.createObjectURL(png);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${baseName}.png`;
        a.click();
        URL.revokeObjectURL(url);
      }
      return;
    }
    const a = document.createElement('a');
    a.href = imgResult.dataUrl;
    a.download = `${baseName}.jpg`;
    a.click();
  };

  const handleGenerateStoryboard = async () => {
    if (!vidPrompt.trim() || vidBusy) return;
    setVidBusy(true);
    setRecordError(null);
    try {
      const resp = await fetch('/api/media/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: vidPrompt.trim(),
          aspectRatio: vidRatio,
          sceneCount: 4,
        }),
      });
      const data = (await resp.json()) as {
        title?: string;
        voiceoverScript?: string;
        scenes?: MotionScene[];
        providerUsed?: string;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Échec du storyboard');
      if (Array.isArray(data.scenes) && data.scenes.length > 0) {
        setScenes(data.scenes);
        elapsedRef.current = 0;
        setPlaying(true);
      }
      if (data.title) setVidTitle(data.title);
      if (data.voiceoverScript) setVoiceover(data.voiceoverScript);
      if (data.providerUsed) setVidProvider(data.providerUsed);

      await addDoc(collection(db, 'users', userId, 'mediaItems'), {
        ownerId: userId,
        kind: 'video',
        prompt: vidPrompt.trim().slice(0, 1900),
        aspectRatio: vidRatio,
        providerUsed: (data.providerUsed || 'Motion Canvas WebM').slice(0, 118),
        scriptText: (data.voiceoverScript || '').slice(0, 5800),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setRecordError(err instanceof Error ? err.message : 'Erreur création storyboard.');
    } finally {
      setVidBusy(false);
    }
  };

  const handleExportWebM = async () => {
    const canvas = canvasRef.current;
    if (!canvas || recording) return;
    setRecordError(null);
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      setRecordError('Votre navigateur ne prend pas en charge l’enregistrement vidéo WebM local.');
      return;
    }

    const totalMs = Math.round(scenes.reduce((s, sc) => s + sc.durationSec, 0) * 1000);
    const stream = canvas.captureStream(30);
    const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        setRecording(false);
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${vidTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '-').slice(0, 36) || 'kevin-motion'}.webm`;
        a.click();
        URL.revokeObjectURL(url);
      };

      elapsedRef.current = 0;
      setPlaying(true);
      setRecording(true);
      recorder.start();
      window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, totalMs + 150);
    } catch {
      setRecording(false);
      setRecordError('Impossible de démarrer l’export vidéo WebM.');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="text-xs font-mono text-ink-subtle">100 % GRATUIT · ILLIMITÉ · SANS CARTE BANCAIRE</p>
            <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight mt-1">Studio Images & Vidéos</h1>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setStudioTab('image')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors ${
                studioTab === 'image' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Images gratuites
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('video')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors ${
                studioTab === 'video' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Vidéo Motion WebM
            </button>
          </div>
        </div>

        {studioTab === 'image' ? (
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-surface border border-line rounded-xl p-5 space-y-4 h-fit">
              <div className="space-y-1.5">
                <label htmlFor="img-prompt" className="text-xs font-medium text-ink-muted">
                  Description du visuel
                </label>
                <textarea
                  id="img-prompt"
                  rows={4}
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  placeholder="Ex. Bureau minimaliste en chêne clair baigné de lumière matinale, plante verte et ordinateur portable…"
                  className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-ink resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="img-style" className="text-xs font-medium text-ink-muted">
                    Direction artistique
                  </label>
                  <select
                    id="img-style"
                    value={imgStyle}
                    onChange={(e) => setImgStyle(e.target.value)}
                    className="w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-ink"
                  >
                    {IMAGE_STYLES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-ink-muted block">Format</span>
                  <div className="grid grid-cols-4 gap-1">
                    {IMAGE_RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setImgRatio(r)}
                        className={`py-2 rounded-md border text-[11px] font-mono tabular-nums transition-colors ${
                          imgRatio === r
                            ? 'border-ink bg-ink text-canvas'
                            : 'border-line text-ink-muted hover:text-ink'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={enhancePrompt}
                  onChange={(e) => setEnhancePrompt(e.target.checked)}
                  className="rounded border-line-strong accent-accent"
                />
                Enrichir automatiquement le prompt via le routeur LLM gratuit
              </label>

              <button
                type="button"
                disabled={imgBusy || !imgPrompt.trim()}
                onClick={() => void handleGenerateImage()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-sm font-medium hover:opacity-90 disabled:opacity-45 transition-opacity"
              >
                {imgBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
                {imgBusy ? 'Création en cours…' : 'Générer l’image'}
              </button>

              {imgError && <p className="text-xs text-err">{imgError}</p>}

              <p className="text-[11px] text-ink-subtle leading-relaxed pt-2 border-t border-line">
                Cascade gratuite : Hugging Face FLUX (si <code className="font-mono">HF_API_TOKEN</code> défini) →
                Pollinations.ai → Atelier Vectoriel SVG IA (illimité, export PNG & SVG).
              </p>
            </div>

            <div className="lg:col-span-7 bg-surface border border-line rounded-xl p-5 flex flex-col justify-between min-h-[380px] gap-4">
              {imgResult ? (
                <>
                  <div className="flex items-center justify-center bg-surface-subtle rounded-lg overflow-hidden border border-line min-h-[300px] p-2">
                    <img
                      src={imgResult.dataUrl}
                      alt={imgPrompt}
                      className="max-h-[460px] w-auto object-contain rounded"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
                    <div className="text-xs text-ink-muted min-w-0">
                      <p className="font-mono text-[11px] text-ink tabular-nums">
                        {imgResult.providerUsed} · {imgResult.aspectRatio} · {(imgResult.latencyMs / 1000).toFixed(2)} s
                      </p>
                      <p className="truncate max-w-md text-ink-subtle mt-0.5" title={imgResult.enhancedPrompt}>
                        {imgResult.enhancedPrompt}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDownloadImage('png')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {imgResult.kind === 'svg' ? 'PNG' : 'Télécharger'}
                      </button>
                      {imgResult.kind === 'svg' && (
                        <button
                          type="button"
                          onClick={() => void handleDownloadImage('svg')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line-strong text-xs font-medium text-ink hover:bg-surface-subtle"
                        >
                          <Download className="w-3.5 h-3.5" />
                          SVG
                        </button>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2">
                  <ImageIcon className="w-8 h-8 text-ink-subtle" />
                  <p className="text-sm font-medium text-ink">Aucun visuel généré dans cette session</p>
                  <p className="text-xs text-ink-subtle max-w-sm">
                    Décrivez votre scène à gauche pour lancer la cascade de génération gratuite.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-surface border border-line rounded-xl p-5 space-y-4 h-fit">
              <div className="space-y-1.5">
                <label htmlFor="vid-prompt" className="text-xs font-medium text-ink-muted">
                  Idée de vidéo motion design
                </label>
                <textarea
                  id="vid-prompt"
                  rows={3}
                  value={vidPrompt}
                  onChange={(e) => setVidPrompt(e.target.value)}
                  placeholder="Ex. Lancer mon guide pratique IA pour freelances en 4 étapes percutantes…"
                  className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-ink resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-muted block">Format vidéo</span>
                <div className="grid grid-cols-3 gap-2">
                  {VIDEO_RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setVidRatio(r)}
                      className={`py-2 rounded-md border text-xs font-mono tabular-nums ${
                        vidRatio === r ? 'border-ink bg-ink text-canvas' : 'border-line text-ink-muted hover:text-ink'
                      }`}
                    >
                      {r} {r === '9:16' ? 'Shorts' : r === '16:9' ? 'HD' : 'Carré'}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={vidBusy || !vidPrompt.trim()}
                onClick={() => void handleGenerateStoryboard()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-sm font-medium hover:opacity-90 disabled:opacity-45"
              >
                {vidBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
                {vidBusy ? 'Écriture du storyboard…' : 'Générer le storyboard animé'}
              </button>

              <div className="space-y-1.5 pt-2 border-t border-line">
                <p className="text-xs font-medium text-ink-muted">Script voix off</p>
                <p className="text-xs text-ink-subtle whitespace-pre-line leading-relaxed max-h-36 overflow-y-auto">
                  {voiceover}
                </p>
              </div>

              {recordError && <p className="text-xs text-err">{recordError}</p>}
            </div>

            <div className="lg:col-span-7 bg-surface border border-line rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-center bg-surface-subtle rounded-lg border border-line p-3 overflow-hidden">
                <canvas
                  ref={canvasRef}
                  className={`${
                    vidRatio === '9:16' ? 'max-h-[440px] w-auto' : 'w-full max-h-[400px] object-contain'
                  } rounded`}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line text-xs font-medium text-ink hover:bg-surface-subtle"
                  >
                    {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {playing ? 'Pause' : 'Lire'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      elapsedRef.current = 0;
                    }}
                    className="p-1.5 rounded-md border border-line text-ink-muted hover:text-ink hover:bg-surface-subtle"
                    aria-label="Recommencer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-xs font-mono text-ink-subtle tabular-nums hidden sm:inline">
                    {scenes.length} scènes · {scenes.reduce((s, sc) => s + sc.durationSec, 0).toFixed(1)} s
                  </span>
                </div>

                <button
                  type="button"
                  disabled={recording}
                  onClick={() => void handleExportWebM()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent text-accent-ink text-xs font-medium hover:bg-accent-hover disabled:opacity-50"
                >
                  {recording ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  {recording ? 'Enregistrement WebM…' : 'Télécharger .webm'}
                </button>
              </div>
              <p className="text-[11px] font-mono text-ink-subtle">{vidProvider}</p>
            </div>
          </div>
        )}

        {/* Saved prompts history (Firestore metadata) */}
        <section className="space-y-3 pt-4 border-t border-line">
          <h2 className="font-display text-lg font-medium">Historique des créations ({gallery.length})</h2>
          {gallery.length === 0 ? (
            <p className="text-xs text-ink-subtle">Vos prompts d’images et de vidéos enregistrés apparaîtront ici.</p>
          ) : (
            <div className="divide-y divide-line border border-line rounded-xl bg-surface">
              {gallery.slice(0, 15).map((item) => (
                <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-ink font-medium truncate">{item.prompt}</p>
                    <p className="font-mono text-[11px] text-ink-subtle tabular-nums">
                      {item.kind === 'video' ? 'Vidéo WebM' : 'Image'} · {item.aspectRatio} · {item.providerUsed || 'Kevin IA'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (item.kind === 'video') {
                          setStudioTab('video');
                          setVidPrompt(item.prompt);
                        } else {
                          setStudioTab('image');
                          setImgPrompt(item.prompt);
                          setImgRatio(item.aspectRatio);
                        }
                      }}
                      className="text-xs text-accent hover:underline"
                    >
                      Remixer
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteDoc(doc(db, 'users', userId, 'mediaItems', item.id))}
                      className="text-ink-subtle hover:text-err p-1"
                      aria-label="Supprimer l’entrée"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
