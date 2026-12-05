import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Moon, Pause, Play, Sun } from 'lucide-react';
import type { ThemeMode } from '../types/kevin';
import authEditorialImg from '../assets/images/kevin_auth_editorial_1796425492387.jpg';
import studioBackdropImg from '../assets/images/kevin_studio_backdrop_1796425492214.jpg';

interface AuthScreenProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignInGoogle: () => Promise<void>;
  errorMessage: string | null;
  busy: boolean;
}

const MOTION_SLIDES = [
  {
    index: '01',
    title: 'Routeur LLM résilient gratuit',
    caption: 'Bascule automatique HTTP 429, 503 et timeout 15 s entre OpenRouter, Gemini, Groq, Cerebras et Mistral.',
  },
  {
    index: '02',
    title: 'Chat multimodal & App Builder',
    caption: 'Analysez images et vidéos, créez des applications web autonomes et testez-les en aperçu isolé.',
  },
  {
    index: '03',
    title: 'Studio média & monétisation',
    caption: 'Générez visuels, vidéos motion WebM téléchargeables, posts réseaux sociaux et suivez vos revenus.',
  },
];

export const AuthScreen: React.FC<AuthScreenProps> = ({
  theme,
  onToggleTheme,
  onSignInGoogle,
  errorMessage,
  busy,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [motionPaused, setMotionPaused] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setMotionPaused(true);
    }
  }, []);

  useEffect(() => {
    if (motionPaused) return;
    const id = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % MOTION_SLIDES.length);
    }, 4800);
    return () => window.clearInterval(id);
  }, [motionPaused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let start = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);

      const t = motionPaused ? 1.2 : (now - start) / 1000;
      const stroke = theme === 'dark' ? 'rgba(243, 242, 238, 0.22)' : 'rgba(22, 22, 20, 0.16)';
      const accent = theme === 'dark' ? 'rgba(96, 165, 250, 0.45)' : 'rgba(29, 78, 216, 0.32)';

      // Subtle architectural orbital arcs
      const cx = w * 0.5;
      const cy = h * 0.46;
      const baseR = Math.min(w, h) * 0.24;

      for (let i = 0; i < 4; i++) {
        const r = baseR + i * 38;
        const rot = t * (0.14 - i * 0.025) * (i % 2 === 0 ? 1 : -1);
        ctx.beginPath();
        ctx.strokeStyle = i === 1 ? accent : stroke;
        ctx.lineWidth = i === 1 ? 1.25 : 0.8;
        ctx.arc(cx, cy, r, rot, rot + Math.PI * 1.35);
        ctx.stroke();

        // Orbital anchor dot
        const px = cx + Math.cos(rot) * r;
        const py = cy + Math.sin(rot) * r;
        ctx.beginPath();
        ctx.fillStyle = i === 1 ? accent : stroke;
        ctx.arc(px, py, i === 1 ? 3.5 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Gentle horizontal wave ribbon near bottom third
      ctx.beginPath();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.85;
      for (let x = 0; x <= w; x += 12) {
        const y = h * 0.72 + Math.sin(x * 0.012 + t * 0.9) * 14 + Math.cos(x * 0.006 - t * 0.5) * 8;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      if (!motionPaused) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [motionPaused, theme]);

  const activeSlide = MOTION_SLIDES[slideIdx];
  const heroSrc = theme === 'dark' ? studioBackdropImg : authEditorialImg;

  return (
    <div className="min-h-screen bg-canvas text-ink grid lg:grid-cols-12">
      {/* Left editorial motion canvas column */}
      <div className="relative lg:col-span-7 min-h-[42vh] lg:min-h-screen overflow-hidden border-b lg:border-b-0 lg:border-r border-line bg-surface-subtle">
        <img
          src={heroSrc}
          alt="Studio architectural Kevin IA"
          referrerPolicy="no-referrer"
          className={`absolute inset-0 w-full h-full object-cover transition-transform duration-[4500ms] ease-out ${
            motionPaused ? 'scale-100' : 'scale-[1.04]'
          }`}
        />
        <div
          className={`absolute inset-0 ${
            theme === 'dark'
              ? 'bg-gradient-to-t from-[#0f1011]/92 via-[#0f1011]/45 to-[#0f1011]/35'
              : 'bg-gradient-to-t from-[#faf9f6]/92 via-[#faf9f6]/35 to-[#faf9f6]/25'
          }`}
        />
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />

        <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10 lg:p-14">
          <div className="flex items-center justify-between">
            <span className="font-display text-xl tracking-tight font-medium">Kevin IA</span>
            <button
              type="button"
              onClick={() => setMotionPaused((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-line-strong/70 bg-surface/75 backdrop-blur-sm text-xs font-medium text-ink hover:bg-surface transition-colors"
              aria-label={motionPaused ? 'Reprendre l’animation' : 'Mettre en pause l’animation'}
            >
              {motionPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {motionPaused ? 'Animer' : 'Pause'}
            </button>
          </div>

          <div className="max-w-lg space-y-5 pt-12 lg:pt-0">
            <p className="font-mono text-xs tracking-wider text-ink-muted tabular-nums">
              {activeSlide.index} / 0{MOTION_SLIDES.length} · 100 % PALIER GRATUIT
            </p>
            <h2 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] leading-[1.1] tracking-tight font-normal">
              {activeSlide.title}
            </h2>
            <p className="text-sm sm:text-base text-ink-muted leading-relaxed">{activeSlide.caption}</p>
            <div className="flex items-center gap-3 pt-2">
              {MOTION_SLIDES.map((s, i) => (
                <button
                  key={s.index}
                  type="button"
                  onClick={() => setSlideIdx(i)}
                  aria-label={`Diapositive ${s.index}`}
                  className={`h-0.5 transition-all duration-300 ${
                    i === slideIdx ? 'w-12 bg-ink' : 'w-5 bg-line-strong hover:bg-ink-muted'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right clean authentication column */}
      <div className="lg:col-span-5 flex flex-col justify-between p-6 sm:p-10 lg:p-14 bg-surface">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-line text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
          </button>
        </div>

        <div className="w-full max-w-sm mx-auto space-y-8 py-10">
          <div className="space-y-3">
            <p className="text-xs font-medium uppercase tracking-widest text-ink-subtle">Espace personnel</p>
            <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight leading-tight">
              Créez, testez et monétisez avec Kevin IA.
            </h1>
            <p className="text-sm text-ink-muted leading-relaxed">
              Connectez-vous pour synchroniser vos conversations, projets App Builder, créations médias et votre coffre
              créateur chiffré sur votre compte privé.
            </p>
          </div>

          <div className="space-y-4">
            <button
              type="button"
              disabled={busy}
              onClick={onSignInGoogle}
              className="w-full flex items-center justify-between px-4 py-3.5 rounded-lg bg-ink text-canvas text-sm font-medium hover:opacity-92 disabled:opacity-50 transition-opacity"
            >
              <span className="flex items-center gap-3">
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.92 2.29-1.96 2.99v2.49h3.17c1.86-1.71 2.93-4.23 2.93-7.21 0-.42-.04-.84-.23-1.25z"
                  />
                  <path
                    fill="currentColor"
                    d="M12.17 22c2.65 0 4.88-.88 6.51-2.38l-3.17-2.49c-.88.59-2.01.94-3.34.94-2.57 0-4.74-1.73-5.52-4.06H3.38v2.57C5 19.79 8.33 22 12.17 22z"
                  />
                  <path
                    fill="currentColor"
                    d="M6.65 14.01c-.2-.59-.31-1.22-.31-1.88s.11-1.29.31-1.88V7.68H3.38A9.82 9.82 0 0 0 2.34 12.13c0 1.6.38 3.11 1.04 4.45l3.27-2.57z"
                  />
                  <path
                    fill="currentColor"
                    d="M12.17 6.19c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.04 3.25 14.82 2.26 12.17 2.26 8.33 2.26 5 4.47 3.38 7.68l3.27 2.57c.78-2.33 2.95-4.06 5.52-4.06z"
                  />
                </svg>
                {busy ? 'Connexion en cours…' : 'Continuer avec Google'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {errorMessage && (
              <p className="text-xs text-err leading-relaxed border border-err/30 bg-err/5 rounded-lg px-3.5 py-2.5">
                {errorMessage}
              </p>
            )}
          </div>

          <div className="pt-6 border-t border-line grid grid-cols-3 gap-4 text-xs">
            <div>
              <p className="font-mono font-medium text-ink tabular-nums">10</p>
              <p className="text-ink-subtle mt-0.5">Fournisseurs gratuits</p>
            </div>
            <div>
              <p className="font-mono font-medium text-ink tabular-nums">15 s</p>
              <p className="text-ink-subtle mt-0.5">Bascule timeout</p>
            </div>
            <div>
              <p className="font-mono font-medium text-ink">Web + Android</p>
              <p className="text-ink-subtle mt-0.5">Python & Kotlin</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-ink-subtle">
          Vos clés API officielles restent exclusivement côté serveur. Aucune collecte tierce de clés.
        </p>
      </div>
    </div>
  );
};
