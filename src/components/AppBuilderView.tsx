import React, { useEffect, useMemo, useState } from 'react';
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
import JSZip from 'jszip';
import {
  AlertTriangle,
  Code2,
  Download,
  Eye,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
  Tablet,
  Trash2,
  Wrench,
} from 'lucide-react';
import { db, timestampToMs } from '../lib/firebase';
import type { AppProjectDoc } from '../types/kevin';

interface AppBuilderViewProps {
  userId: string;
}

const DEFAULT_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Calculateur de marge créateur</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #faf9f6; color: #161614; padding: 24px; }
  .wrap { max-width: 560px; margin: 24px auto; background: #fff; border: 1px solid #e4e1d8; border-radius: 14px; padding: 28px; }
  h1 { font-family: Georgia, serif; font-size: 1.75rem; font-weight: 500; margin: 0 0 6px; }
  p.sub { color: #52514b; margin: 0 0 24px; font-size: 0.92rem; }
  label { display: block; font-size: 0.82rem; font-weight: 600; margin-bottom: 6px; color: #3f3e39; }
  input { width: 100%; padding: 10px 12px; border: 1px solid #c8c3b6; border-radius: 8px; font-size: 0.95rem; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-top: 8px; }
  .kpi { background: #f3f1ec; border-radius: 10px; padding: 14px; }
  .kpi span { display: block; font-size: 0.75rem; color: #52514b; }
  .kpi strong { font-size: 1.35rem; font-variant-numeric: tabular-nums; display: block; margin-top: 4px; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>Calculateur de revenus</h1>
    <p class="sub">Estimez vos ventes mensuelles nettes pour un produit numérique.</p>
    <label for="price">Prix de vente (€)</label>
    <input id="price" type="number" value="29" min="1" />
    <label for="qty">Ventes par mois</label>
    <input id="qty" type="number" value="40" min="0" />
    <label for="fees">Frais plateforme (%)</label>
    <input id="fees" type="number" value="5" min="0" max="90" />
    <div class="grid">
      <div class="kpi"><span>Chiffre d’affaires brut</span><strong id="gross">1 160 €</strong></div>
      <div class="kpi"><span>Revenu net estimé</span><strong id="net">1 102 €</strong></div>
    </div>
  </div>
  <script>
    const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' €';
    const update = () => {
      const p = Number(document.getElementById('price').value) || 0;
      const q = Number(document.getElementById('qty').value) || 0;
      const f = Math.min(90, Math.max(0, Number(document.getElementById('fees').value) || 0));
      const g = p * q;
      document.getElementById('gross').textContent = fmt(g);
      document.getElementById('net').textContent = fmt(g * (1 - f / 100));
    };
    ['price', 'qty', 'fees'].forEach(id => document.getElementById(id).addEventListener('input', update));
    update();
  </script>
</body>
</html>`;

const BUILDER_TEMPLATES = [
  'Tableau de suivi d’habitudes quotidiennes avec graphique de progression',
  'Générateur de factures freelance en français avec calcul TVA et impression',
  'Minuteur Pomodoro minimaliste avec liste de tâches persistante en localStorage',
  'Convertisseur multi-devises EUR / USD / XOF / XAF avec historique',
];

export const AppBuilderView: React.FC<AppBuilderViewProps> = ({ userId }) => {
  const [projects, setProjects] = useState<AppProjectDoc[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('Calculateur de marge créateur');
  const [prompt, setPrompt] = useState('');
  const [htmlCode, setHtmlCode] = useState(DEFAULT_HTML);
  const [version, setVersion] = useState(1);
  const [providerUsed, setProviderUsed] = useState<string>('Modèle local');
  const [notes, setNotes] = useState<string>('Modifiez le code ou décrivez une nouvelle application à générer.');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [panelTab, setPanelTab] = useState<'preview' | 'code'>('preview');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [consoleErrors, setConsoleErrors] = useState<string[]>([]);
  const [reloadNonce, setReloadNonce] = useState(0);

  const previewToken = useMemo(() => `kvn-${Math.random().toString(36).slice(2, 10)}`, []);

  useEffect(() => {
    const q = query(collection(db, 'users', userId, 'appProjects'), where('ownerId', '==', userId), limit(40));
    const unsub = onSnapshot(q, (snap) => {
      const list: AppProjectDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || userId),
            title: String(data.title || 'Sans titre'),
            prompt: String(data.prompt || ''),
            htmlCode: String(data.htmlCode || ''),
            version: Number(data.version || 1),
            providerUsed: data.providerUsed ? String(data.providerUsed) : undefined,
            createdAtMs: timestampToMs(data.createdAt),
            updatedAtMs: timestampToMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      setProjects(list);
    });
    return () => unsub();
  }, [userId]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const d = event.data as { type?: string; token?: string; message?: string } | null;
      if (!d || d.type !== 'kevin-preview-error' || d.token !== previewToken) return;
      if (typeof d.message === 'string' && d.message.trim()) {
        const clean = d.message.trim().slice(0, 260);
        setConsoleErrors((prev) => (prev.includes(clean) ? prev : [...prev.slice(-7), clean]));
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [previewToken]);

  const wrappedSrcDoc = useMemo(() => {
    const guard = `<script>(function(){var tok=${JSON.stringify(previewToken)};window.addEventListener('error',function(e){try{window.parent.postMessage({type:'kevin-preview-error',token:tok,message:String(e.message||'Erreur JS')+(e.lineno?' (ligne '+e.lineno+')':'')},'*');}catch(_){}});window.addEventListener('unhandledrejection',function(e){try{window.parent.postMessage({type:'kevin-preview-error',token:tok,message:'Promesse rejetée: '+String(e.reason||'inconnue')},'*');}catch(_){}});})();</script>`;
    if (htmlCode.includes('<head>')) {
      return htmlCode.replace('<head>', `<head>${guard}`);
    }
    return `${guard}${htmlCode}`;
  }, [htmlCode, previewToken]);

  const handleGenerate = async (fixMode = false, customPrompt?: string) => {
    const reqPrompt = (customPrompt ?? prompt).trim();
    if (!fixMode && !reqPrompt) return;
    setGenerating(true);
    setSavedNotice(null);
    try {
      const resp = await fetch('/api/builder/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: fixMode ? 'Corrige proprement les erreurs d’exécution signalées sans casser le design.' : reqPrompt,
          existingCode: activeId || fixMode ? htmlCode : '',
          consoleErrors: fixMode ? consoleErrors : [],
        }),
      });
      const data = (await resp.json()) as {
        title?: string;
        notes?: string;
        htmlCode?: string;
        routeMeta?: { providerName?: string; latencyMs?: number };
        queued?: boolean;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Échec de génération');
      if (data.queued) {
        setNotes(data.notes || 'Requête mise en file de reprise.');
        return;
      }
      if (data.htmlCode) {
        setHtmlCode(data.htmlCode);
        setConsoleErrors([]);
        setReloadNonce((n) => n + 1);
        setVersion((v) => v + 1);
      }
      if (data.title && !fixMode) setTitle(data.title);
      if (data.notes) setNotes(data.notes);
      if (data.routeMeta?.providerName) {
        setProviderUsed(data.routeMeta.providerName);
      }
      setPanelTab('preview');
    } catch (err) {
      setNotes(err instanceof Error ? err.message : 'Erreur lors de la génération.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveProject = async () => {
    if (!htmlCode.trim()) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      const safeTitle = (title.trim() || 'Application Kevin IA').slice(0, 138);
      const safePrompt = (prompt.trim() || safeTitle).slice(0, 3900);
      const safeCode = htmlCode.slice(0, 195000);
      if (activeId) {
        await updateDoc(doc(db, 'users', userId, 'appProjects', activeId), {
          title: safeTitle,
          prompt: safePrompt,
          htmlCode: safeCode,
          version: Math.max(1, Math.round(version)),
          providerUsed: providerUsed.slice(0, 118),
          updatedAt: serverTimestamp(),
        });
      } else {
        const ref = await addDoc(collection(db, 'users', userId, 'appProjects'), {
          ownerId: userId,
          title: safeTitle,
          prompt: safePrompt,
          htmlCode: safeCode,
          version: Math.max(1, Math.round(version)),
          providerUsed: providerUsed.slice(0, 118),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setActiveId(ref.id);
      }
      setSavedNotice('Projet enregistré');
      window.setTimeout(() => setSavedNotice(null), 2200);
    } catch (err) {
      setSavedNotice(err instanceof Error ? err.message : 'Échec de sauvegarde');
    } finally {
      setSaving(false);
    }
  };

  const handleExportZip = async () => {
    const zip = new JSZip();
    zip.file('index.html', htmlCode);
    zip.file(
      'README.md',
      `# ${title}\n\nGénéré avec **Kevin IA App Builder** (v${version}).\n\nOuvrez simplement \`index.html\` dans un navigateur moderne pour lancer l'application.\n`
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').slice(0, 40) || 'kevin-app'}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteProject = async (id: string) => {
    await deleteDoc(doc(db, 'users', userId, 'appProjects', id));
    if (activeId === id) {
      setActiveId(null);
      setTitle('Nouveau projet');
      setHtmlCode(DEFAULT_HTML);
      setVersion(1);
    }
  };

  const frameWidth =
    viewport === 'mobile' ? 'w-[375px] max-w-full' : viewport === 'tablet' ? 'w-[768px] max-w-full' : 'w-full';

  return (
    <div className="h-full flex flex-col lg:flex-row min-h-0 bg-canvas">
      {/* Left control column */}
      <div className="w-full lg:w-[360px] xl:w-[400px] shrink-0 border-b lg:border-b-0 lg:border-r border-line bg-surface flex flex-col min-h-0 overflow-y-auto">
        <div className="p-4 border-b border-line flex items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-lg font-medium tracking-tight">App Builder</h1>
            <p className="text-xs text-ink-subtle font-mono tabular-nums">
              v{version} · {providerUsed}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveId(null);
              setTitle('Nouvelle application');
              setPrompt('');
              setHtmlCode(DEFAULT_HTML);
              setVersion(1);
              setConsoleErrors([]);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line text-xs font-medium text-ink hover:bg-surface-subtle"
          >
            <Plus className="w-3.5 h-3.5" />
            Nouveau
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="builder-title" className="text-xs font-medium text-ink-muted">
              Nom du projet
            </label>
            <input
              id="builder-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="builder-prompt" className="text-xs font-medium text-ink-muted">
              {activeId ? 'Décrire une amélioration' : 'Décrire l’application à construire'}
            </label>
            <textarea
              id="builder-prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ex. Crée un tableau de bord budget personnel avec ajout de dépenses, catégories et graphique…"
              className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-ink resize-none leading-relaxed"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={generating || !prompt.trim()}
              onClick={() => void handleGenerate(false)}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-45 transition-opacity"
            >
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Code2 className="w-3.5 h-3.5" />}
              {generating ? 'Génération…' : activeId ? 'Mettre à jour' : 'Construire l’app'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProject()}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-line-strong text-xs font-medium text-ink hover:bg-surface-subtle disabled:opacity-50"
              title="Sauvegarder dans Firestore"
            >
              <Save className="w-3.5 h-3.5" />
              Sauver
            </button>
          </div>

          {savedNotice && <p className="text-xs text-ok font-medium">{savedNotice}</p>}
          {notes && <p className="text-xs text-ink-muted leading-relaxed border-t border-line pt-3">{notes}</p>}

          {consoleErrors.length > 0 && (
            <div className="rounded-lg border border-err/35 bg-err/5 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-err">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{consoleErrors.length} erreur(s) dans l’aperçu</span>
              </div>
              <ul className="space-y-1 text-[11px] font-mono text-ink-muted max-h-24 overflow-y-auto">
                {consoleErrors.map((err, i) => (
                  <li key={i} className="truncate" title={err}>
                    {err}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-err text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                <Wrench className="w-3.5 h-3.5" />
                Corriger cette erreur
              </button>
            </div>
          )}

          {/* Quick templates */}
          <div className="space-y-2 pt-2 border-t border-line">
            <p className="text-xs font-medium text-ink-subtle">Idées rapides</p>
            <div className="space-y-1.5">
              {BUILDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => {
                    setPrompt(tpl);
                    setActiveId(null);
                    void handleGenerate(false, tpl);
                  }}
                  className="w-full text-left text-xs text-ink-muted hover:text-ink px-2.5 py-1.5 rounded-md hover:bg-surface-subtle transition-colors"
                >
                  {tpl}
                </button>
              ))}
            </div>
          </div>

          {/* Saved projects */}
          <div className="space-y-2 pt-2 border-t border-line">
            <p className="text-xs font-medium text-ink-subtle">Projets sauvegardés ({projects.length})</p>
            {projects.length === 0 ? (
              <p className="text-xs text-ink-subtle">Aucun projet enregistré pour le moment.</p>
            ) : (
              <div className="space-y-1">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className={`group flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs ${
                      activeId === p.id ? 'bg-surface-subtle text-ink font-medium' : 'text-ink-muted hover:bg-surface-subtle/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(p.id);
                        setTitle(p.title);
                        setPrompt(p.prompt);
                        setHtmlCode(p.htmlCode);
                        setVersion(p.version);
                        setProviderUsed(p.providerUsed || 'Kevin IA');
                        setConsoleErrors([]);
                        setReloadNonce((n) => n + 1);
                      }}
                      className="flex-1 text-left truncate"
                    >
                      {p.title} <span className="font-mono text-[11px] text-ink-subtle">· v{p.version}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProject(p.id)}
                      className="opacity-0 group-hover:opacity-100 text-ink-subtle hover:text-err p-0.5"
                      aria-label="Supprimer le projet"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right sandboxed preview / code pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-[420px]">
        <div className="px-4 py-2.5 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPanelTab('preview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
                panelTab === 'preview' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Aperçu isolé
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('code')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
                panelTab === 'code' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Code HTML
            </button>
          </div>

          <div className="flex items-center gap-2">
            {panelTab === 'preview' && (
              <div className="flex items-center border border-line rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => setViewport('desktop')}
                  className={`p-1.5 ${viewport === 'desktop' ? 'bg-surface-subtle text-ink' : 'text-ink-subtle hover:text-ink'}`}
                  aria-label="Vue bureau"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('tablet')}
                  className={`p-1.5 border-x border-line ${
                    viewport === 'tablet' ? 'bg-surface-subtle text-ink' : 'text-ink-subtle hover:text-ink'
                  }`}
                  aria-label="Vue tablette"
                >
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('mobile')}
                  className={`p-1.5 ${viewport === 'mobile' ? 'bg-surface-subtle text-ink' : 'text-ink-subtle hover:text-ink'}`}
                  aria-label="Vue mobile"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setConsoleErrors([]);
                setReloadNonce((n) => n + 1);
              }}
              className="p-1.5 rounded-md border border-line text-ink-muted hover:text-ink hover:bg-surface-subtle"
              aria-label="Recharger l’aperçu"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleExportZip()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line-strong text-xs font-medium text-ink hover:bg-surface-subtle"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter ZIP
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto bg-surface-subtle/70 p-4 flex justify-center">
          {panelTab === 'preview' ? (
            <iframe
              key={reloadNonce}
              title={`Aperçu sandbox — ${title}`}
              sandbox="allow-scripts"
              srcDoc={wrappedSrcDoc}
              className={`${frameWidth} h-full min-h-[420px] bg-white border border-line rounded-lg transition-all duration-200`}
            />
          ) : (
            <textarea
              value={htmlCode}
              onChange={(e) => setHtmlCode(e.target.value)}
              spellCheck={false}
              className="w-full h-full min-h-[420px] rounded-lg border border-line bg-surface p-4 font-mono text-xs leading-relaxed text-ink focus:outline-none resize-none"
            />
          )}
        </div>
      </div>
    </div>
  );
};
