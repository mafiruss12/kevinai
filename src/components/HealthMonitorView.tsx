import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Zap,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type {
  OpenRouterFreeModel,
  ProviderStatusItem,
  RetryQueueItem,
  RouteLogEntry,
  RouterSummary,
} from '../types/kevin';

interface HealthMonitorViewProps {
  openRouterModels: OpenRouterFreeModel[];
  onRefreshOpenRouter: (force?: boolean) => Promise<void>;
}

interface BenchmarkReport {
  ranAt: string;
  overallScore: number;
  avgQuality: number;
  avgLatencyMs: number;
  results: Array<{
    id: string;
    label: string;
    providerName: string;
    modelUsed: string;
    latencyMs: number;
    fallbackCount: number;
    qualityScore: number;
    speedScore: number;
    passed: boolean;
    excerpt: string;
  }>;
}

export const HealthMonitorView: React.FC<HealthMonitorViewProps> = ({
  openRouterModels,
  onRefreshOpenRouter,
}) => {
  const [subTab, setSubTab] = useState<'providers' | 'catalog' | 'logs' | 'code'>('providers');
  const [providers, setProviders] = useState<ProviderStatusItem[]>([]);
  const [summary, setSummary] = useState<RouterSummary | null>(null);
  const [logs, setLogs] = useState<RouteLogEntry[]>([]);
  const [retryQueue, setRetryQueue] = useState<RetryQueueItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [benchBusy, setBenchBusy] = useState(false);
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null);

  const [faultBusy, setFaultBusy] = useState<string | null>(null);
  const [faultTrace, setFaultTrace] = useState<string | null>(null);

  const [catalogFilter, setCatalogFilter] = useState('');
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);

  // Code explorer state (/python-router & /kotlin-kevin-ia)
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [fileLoading, setFileLoading] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, logsRes] = await Promise.all([fetch('/api/router/status'), fetch('/api/router/logs')]);
      if (statusRes.ok) {
        const s = (await statusRes.json()) as { providers: ProviderStatusItem[]; summary: RouterSummary };
        setProviders(s.providers || []);
        setSummary(s.summary || null);
      }
      if (logsRes.ok) {
        const l = (await logsRes.json()) as { logs: RouteLogEntry[]; retryQueue: RetryQueueItem[] };
        setLogs(l.logs || []);
        setRetryQueue(l.retryQueue || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (subTab !== 'code' || projectFiles.length > 0) return;
    void (async () => {
      const resp = await fetch('/api/project/tree');
      if (!resp.ok) return;
      const data = (await resp.json()) as { files?: string[] };
      const list = data.files || [];
      setProjectFiles(list);
      if (list.length > 0) {
        const preferred = list.find((f) => f.endsWith('router_engine.py')) || list[0];
        setSelectedFile(preferred);
      }
    })();
  }, [subTab, projectFiles.length]);

  useEffect(() => {
    if (!selectedFile) return;
    setFileLoading(true);
    void (async () => {
      try {
        const resp = await fetch(`/api/project/file?path=${encodeURIComponent(selectedFile)}`);
        if (resp.ok) {
          const data = (await resp.json()) as { content?: string };
          setFileContent(data.content || '');
        }
      } finally {
        setFileLoading(false);
      }
    })();
  }, [selectedFile]);

  const handleResetBreakers = async () => {
    await fetch('/api/router/reset-breakers', { method: 'POST' });
    await loadAll();
  };

  const handleSimulateFallback = async (fault: '429' | '503' | 'timeout') => {
    setFaultBusy(fault);
    setFaultTrace(null);
    try {
      const resp = await fetch('/api/router/test-fallback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simulateFault: fault }),
      });
      const data = (await resp.json()) as {
        providerName?: string;
        modelUsed?: string;
        latencyMs?: number;
        fallbackCount?: number;
        attempts?: Array<{ providerName: string; status: string }>;
      };
      const chain = (data.attempts || []).map((a) => `${a.providerName} (${a.status})`).join(' → ');
      setFaultTrace(
        `Chaîne testée : ${chain || 'aucune'} · Final : ${data.providerName || 'Plan B'} (${data.latencyMs || 0} ms)`
      );
      await loadAll();
    } finally {
      setFaultBusy(null);
    }
  };

  const handleRunBenchmark = async () => {
    setBenchBusy(true);
    try {
      const resp = await fetch('/api/router/benchmark', { method: 'POST' });
      if (resp.ok) {
        const report = (await resp.json()) as BenchmarkReport;
        setBenchReport(report);
      }
      await loadAll();
    } finally {
      setBenchBusy(false);
    }
  };

  const handleExportLogs = (format: 'json' | 'csv') => {
    const content =
      format === 'json'
        ? JSON.stringify(logs, null, 2)
        : [
            'timestamp,event,provider,model,httpStatus,latencyMs,mode,reason',
            ...logs.map((l) =>
              [
                l.timestamp,
                l.event,
                `"${l.providerName.replace(/"/g, '""')}"`,
                `"${l.model.replace(/"/g, '""')}"`,
                l.httpStatus ?? '',
                l.latencyMs,
                l.mode,
                `"${l.reason.replace(/"/g, '""')}"`,
              ].join(',')
            ),
          ].join('\n');
    const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kevin-ia-router-logs.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredCatalog = useMemo(() => {
    const q = catalogFilter.trim().toLowerCase();
    if (!q) return openRouterModels;
    return openRouterModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.modality.toLowerCase().includes(q)
    );
  }, [openRouterModels, catalogFilter]);

  const latencyChartData = useMemo(
    () =>
      providers
        .filter((p) => p.avgLatencyMs !== null || p.keyCount > 0)
        .map((p) => ({
          name: p.name.replace(' Free', '').replace('Google ', ''),
          latence: p.avgLatencyMs ?? 0,
          succes: p.successCount,
        })),
    [providers]
  );

  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="text-xs font-mono text-ink-subtle">BASCULE AUTO HTTP 429 / 503 · TIMEOUT 15 S · PYTHON & NODE</p>
            <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight mt-1">
              État de l’Intelligence & Routeur
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={benchBusy}
              onClick={() => void handleRunBenchmark()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-50"
            >
              {benchBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
              {benchBusy ? 'Évaluation…' : 'Lancer l’auto-benchmark'}
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-subtle"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          </div>
        </div>

        {/* Summary KPI strip */}
        {summary && (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
              <p className="text-xs text-ink-subtle">Fournisseurs actifs</p>
              <p className="font-mono text-xl font-medium tabular-nums">
                {summary.readyProviders}/{providers.length}
              </p>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
              <p className="text-xs text-ink-subtle">Clés env. chargées</p>
              <p className="font-mono text-xl font-medium tabular-nums">{summary.totalKeys}</p>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
              <p className="text-xs text-ink-subtle">Taux de succès</p>
              <p className="font-mono text-xl font-medium tabular-nums">{summary.globalSuccessRate} %</p>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
              <p className="text-xs text-ink-subtle">Bascules effectuées</p>
              <p className="font-mono text-xl font-medium tabular-nums">{summary.totalFallbacks}</p>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4 space-y-1 col-span-2 lg:col-span-1">
              <p className="text-xs text-ink-subtle">Cache / File reprise</p>
              <p className="font-mono text-xl font-medium tabular-nums">
                {summary.cacheSize} / {summary.retryQueueSize}
              </p>
            </div>
          </div>
        )}

        {/* Benchmark Report */}
        {benchReport && (
          <section className="bg-surface border border-line rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-ink-subtle">
                  AUTO-BENCHMARK RÉEL · {new Date(benchReport.ranAt).toLocaleTimeString('fr-FR')}
                </p>
                <h2 className="font-display text-xl font-medium mt-0.5">
                  Score d’intelligence : <span className="font-mono tabular-nums">{benchReport.overallScore}/100</span>
                </h2>
              </div>
              <p className="text-xs font-mono text-ink-muted tabular-nums">
                Qualité moy. {benchReport.avgQuality} % · Latence moy. {(benchReport.avgLatencyMs / 1000).toFixed(2)} s
              </p>
            </div>
            <div className="grid md:grid-cols-3 gap-3">
              {benchReport.results.map((r) => (
                <div key={r.id} className="rounded-lg border border-line bg-canvas p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-ink">{r.label}</span>
                    <span className={`font-mono tabular-nums ${r.passed ? 'text-ok' : 'text-err'}`}>
                      {r.qualityScore}/100
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-ink-subtle tabular-nums truncate">
                    {r.providerName} · {(r.latencyMs / 1000).toFixed(2)} s
                  </p>
                  <p className="text-ink-muted line-clamp-2 leading-relaxed">{r.excerpt}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Sub-navigation underline tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-line">
          {[
            { id: 'providers', label: 'Fournisseurs & Latence' },
            { id: 'catalog', label: `OpenRouter :free (${openRouterModels.length})` },
            { id: 'logs', label: `Logs de bascule (${logs.length})` },
            { id: 'code', label: 'Code Python & Kotlin' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                subTab === t.id ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'providers' && (
          <div className="space-y-6">
            {/* Fallback simulator bar */}
            <div className="bg-surface border border-line rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-ink">Tester la bascule automatique (fallback)</p>
                <p className="text-xs text-ink-subtle">
                  Simule une panne sur le premier fournisseur actif pour vérifier le passage immédiat au suivant.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['429', '503', 'timeout'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    disabled={faultBusy !== null}
                    onClick={() => void handleSimulateFallback(code)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line-strong text-xs font-mono text-ink hover:bg-surface-subtle disabled:opacity-50"
                  >
                    {faultBusy === code ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                    {code === 'timeout' ? 'Timeout 15s' : `HTTP ${code}`}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void handleResetBreakers()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line text-xs text-ink-muted hover:text-ink"
                >
                  <RotateCcw className="w-3 h-3" />
                  Réinitialiser pauses
                </button>
              </div>
              {faultTrace && (
                <p className="w-full text-xs font-mono text-accent pt-2 border-t border-line">{faultTrace}</p>
              )}
            </div>

            {/* Ordered provider table */}
            <div className="bg-surface border border-line rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line text-left text-ink-subtle">
                      <th className="px-4 py-3 font-medium">#</th>
                      <th className="px-4 py-3 font-medium">Fournisseur</th>
                      <th className="px-4 py-3 font-medium">Modèle par défaut</th>
                      <th className="px-4 py-3 font-medium">État</th>
                      <th className="px-4 py-3 font-medium">Clés (.env)</th>
                      <th className="px-4 py-3 font-medium text-right">Latence moy.</th>
                      <th className="px-4 py-3 font-medium text-right">Succès / Échecs</th>
                      <th className="px-4 py-3 font-medium text-right">Portail officiel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {providers.map((p) => {
                      const stateLabel =
                        p.status === 'ready'
                          ? 'Prêt'
                          : p.status === 'cooldown'
                            ? `Pause ${p.cooldownRemainingSec}s`
                            : 'Clé env. requise';
                      const stateColor =
                        p.status === 'ready'
                          ? 'text-ok'
                          : p.status === 'cooldown'
                            ? 'text-warn'
                            : 'text-ink-subtle';
                      return (
                        <tr key={p.id} className="hover:bg-surface-subtle/40">
                          <td className="px-4 py-3 font-mono text-ink-subtle tabular-nums">{p.priority}</td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-ink">{p.name}</p>
                            <p className="text-[11px] text-ink-subtle">{p.freeTierNote}</p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                            {p.defaultModel}
                          </td>
                          <td className={`px-4 py-3 font-medium whitespace-nowrap ${stateColor}`}>{stateLabel}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                            {p.keyCount > 0 ? `${p.keyCount} active(s)` : p.envHint}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {p.avgLatencyMs !== null ? `${p.avgLatencyMs} ms` : '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {p.successCount} / {p.failureCount}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <a
                              href={p.signupUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-accent hover:underline"
                            >
                              Obtenir
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {latencyChartData.length > 0 && (
              <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
                <h2 className="font-display text-lg font-medium">Latence moyenne par fournisseur (ms)</h2>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={latencyChartData} margin={{ top: 8, right: 8, bottom: 0, left: -10 }}>
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--text-subtle)' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: 'var(--text-subtle)' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border-line)',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="latence" fill="var(--brand-accent)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <p className="text-xs text-ink-subtle leading-relaxed">
              Multi-clés officielles supportées côté serveur via variables séparées par des virgules (ex.{' '}
              <code className="font-mono">OPENROUTER_API_KEYS=sk-or-...,sk-or-...</code> et{' '}
              <code className="font-mono">GROQ_API_KEYS=gsk_...,gsk_...</code>) dans <code className="font-mono">.env</code>.
              Pour des raisons légales et de sécurité, Kevin IA n’extrait jamais de clés tierces sur Internet.
            </p>
          </div>
        )}

        {subTab === 'catalog' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
                <input
                  type="text"
                  value={catalogFilter}
                  onChange={(e) => setCatalogFilter(e.target.value)}
                  placeholder="Filtrer par nom, id ou modalité (ex. qwen, llama, image)…"
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-line bg-surface text-xs text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <button
                type="button"
                disabled={catalogRefreshing}
                onClick={async () => {
                  setCatalogRefreshing(true);
                  try {
                    await onRefreshOpenRouter(true);
                  } finally {
                    setCatalogRefreshing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-subtle"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${catalogRefreshing ? 'animate-spin' : ''}`} />
                Synchroniser OpenRouter
              </button>
            </div>

            <div className="bg-surface border border-line rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line text-left text-ink-subtle">
                      <th className="px-4 py-2.5 font-medium">Identifiant gratuit (:free)</th>
                      <th className="px-4 py-2.5 font-medium">Modalité</th>
                      <th className="px-4 py-2.5 font-medium text-right">Contexte</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredCatalog.slice(0, 80).map((m) => (
                      <tr key={m.id} className="hover:bg-surface-subtle/40">
                        <td className="px-4 py-2.5">
                          <p className="font-mono text-[11px] font-medium text-ink">{m.id}</p>
                          <p className="text-[11px] text-ink-subtle line-clamp-1">{m.name}</p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-ink-muted whitespace-nowrap">{m.modality}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {new Intl.NumberFormat('fr-FR').format(m.contextLength)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {subTab === 'logs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">
                Journal chronologique en direct des réponses, codes HTTP 429/503, timeouts 15 s et bascules.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportLogs('csv')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line text-xs text-ink hover:bg-surface-subtle"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportLogs('json')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line text-xs text-ink hover:bg-surface-subtle"
                >
                  <Download className="w-3.5 h-3.5" />
                  JSON
                </button>
              </div>
            </div>

            <div className="bg-surface border border-line rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line text-left text-ink-subtle">
                      <th className="px-3.5 py-2.5 font-medium">Heure</th>
                      <th className="px-3.5 py-2.5 font-medium">Événement</th>
                      <th className="px-3.5 py-2.5 font-medium">Fournisseur</th>
                      <th className="px-3.5 py-2.5 font-medium">HTTP</th>
                      <th className="px-3.5 py-2.5 font-medium text-right">Latence</th>
                      <th className="px-3.5 py-2.5 font-medium">Détail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {logs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-ink-subtle">
                          Aucun appel journalisé pour cette session. Envoyez un message ou simulez une bascule.
                        </td>
                      </tr>
                    ) : (
                      logs.map((l) => {
                        const color =
                          l.event === 'success' || l.event === 'media'
                            ? 'text-ok'
                            : l.event === 'fallback' || l.event === 'simulated_fault' || l.event === 'cache'
                              ? 'text-warn'
                              : 'text-err';
                        return (
                          <tr key={l.id} className="hover:bg-surface-subtle/40">
                            <td className="px-3.5 py-2 font-mono text-[11px] text-ink-subtle tabular-nums whitespace-nowrap">
                              {new Date(l.timestamp).toLocaleTimeString('fr-FR')}
                            </td>
                            <td className={`px-3.5 py-2 font-mono text-[11px] whitespace-nowrap ${color}`}>{l.event}</td>
                            <td className="px-3.5 py-2 whitespace-nowrap">
                              <span className="font-medium text-ink">{l.providerName}</span>
                              {l.keySlot && <span className="text-ink-subtle font-mono text-[10px]"> · {l.keySlot}</span>}
                            </td>
                            <td className="px-3.5 py-2 font-mono text-[11px] tabular-nums">{l.httpStatus ?? '—'}</td>
                            <td className="px-3.5 py-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                              {l.latencyMs} ms
                            </td>
                            <td className="px-3.5 py-2 text-ink-muted max-w-xs truncate" title={l.reason}>
                              {l.reason}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {retryQueue.length > 0 && (
              <div className="bg-surface border border-line rounded-xl p-4 space-y-2">
                <h3 className="text-xs font-medium text-ink">File de reprise (Plan B) · {retryQueue.length}</h3>
                <div className="divide-y divide-line text-xs">
                  {retryQueue.map((item) => (
                    <div key={item.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] text-ink-subtle">
                          #{item.id} · {item.mode} · {item.reason}
                        </p>
                        <p className="truncate text-ink">{item.promptPreview}</p>
                      </div>
                      <span className="font-mono text-[11px] text-ink-subtle whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleTimeString('fr-FR')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'code' && (
          <div className="grid lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 bg-surface border border-line rounded-xl p-3 space-y-1 max-h-[540px] overflow-y-auto">
              <p className="px-2 py-1 text-xs font-medium text-ink-subtle">Fichiers Python & Kotlin</p>
              {projectFiles.length === 0 ? (
                <p className="px-2 py-4 text-xs text-ink-subtle">Chargement de l’arborescence…</p>
              ) : (
                projectFiles.map((fp) => (
                  <button
                    key={fp}
                    type="button"
                    onClick={() => setSelectedFile(fp)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left font-mono text-[11px] transition-colors ${
                      selectedFile === fp
                        ? 'bg-surface-subtle text-ink font-medium'
                        : 'text-ink-muted hover:text-ink hover:bg-surface-subtle/60'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 text-ink-subtle" />
                    <span className="truncate">{fp}</span>
                  </button>
                ))
              )}
            </div>

            <div className="lg:col-span-8 bg-surface border border-line rounded-xl overflow-hidden flex flex-col max-h-[540px]">
              <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-ink truncate">{selectedFile || 'Sélectionnez un fichier'}</span>
                <button
                  type="button"
                  disabled={!fileContent}
                  onClick={async () => {
                    await navigator.clipboard.writeText(fileContent);
                    setCopiedCode(true);
                    window.setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line text-xs text-ink-muted hover:text-ink"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCode ? 'Copié' : 'Copier'}
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-ink bg-canvas">
                <code>{fileLoading ? 'Chargement…' : fileContent}</code>
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
