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
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db, timestampToMs } from '../lib/firebase';
import type {
  CurrencyCode,
  RevenueChannel,
  RevenueEntryDoc,
  SocialNetwork,
  SocialPostDoc,
  UserProfile,
} from '../types/kevin';
import { isSafeHttpUrl } from '../utils/markdown';

interface MonetizationViewProps {
  userId: string;
  profile: UserProfile;
  onProfileSaved: (updated: Partial<UserProfile>) => void;
}

const NETWORKS: SocialNetwork[] = ['LinkedIn', 'X', 'TikTok', 'Instagram', 'YouTube Shorts', 'Produit'];
const CHANNELS: RevenueChannel[] = [
  'Affiliation',
  'Produit numérique',
  'Freelance IA',
  'Contenu sponsorisé',
  'Micro-SaaS',
];
const CURRENCIES: CurrencyCode[] = ['EUR', 'USD', 'XOF', 'XAF'];

function formatMoney(amount: number, currency: CurrencyCode): string {
  const formatted = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(amount);
  if (currency === 'EUR') return `${formatted} €`;
  if (currency === 'USD') return `${formatted} $`;
  return `${formatted} ${currency}`;
}

export const MonetizationView: React.FC<MonetizationViewProps> = ({ userId, profile, onProfileSaved }) => {
  const [subTab, setSubTab] = useState<'posts' | 'revenue' | 'profile'>('posts');

  // Social posts state
  const [posts, setPosts] = useState<SocialPostDoc[]>([]);
  const [network, setNetwork] = useState<SocialNetwork>('LinkedIn');
  const [topic, setTopic] = useState('');
  const [goal, setGoal] = useState('Notoriété et conversion produit');
  const [genBusy, setGenBusy] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Revenue state
  const [entries, setEntries] = useState<RevenueEntryDoc[]>([]);
  const [revLabel, setRevLabel] = useState('');
  const [revChannel, setRevChannel] = useState<RevenueChannel>('Produit numérique');
  const [revAmount, setRevAmount] = useState('');
  const [revDate, setRevDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [revBusy, setRevBusy] = useState(false);

  // Creator profile vault (saved strictly on form submit)
  const [displayName, setDisplayName] = useState(profile.displayName || '');
  const [brandName, setBrandName] = useState(profile.brandName || '');
  const [niche, setNiche] = useState(profile.niche || '');
  const [targetAudience, setTargetAudience] = useState(profile.targetAudience || '');
  const [bio, setBio] = useState(profile.bio || '');
  const [affiliateUrl, setAffiliateUrl] = useState(profile.affiliateUrl || '');
  const [paymentLink, setPaymentLink] = useState(profile.paymentLink || '');
  const [contactEmail, setContactEmail] = useState(profile.contactEmail || '');
  const [monthlyGoal, setMonthlyGoal] = useState(String(profile.monthlyGoal ?? 1000));
  const [currency, setCurrency] = useState<CurrencyCode>(profile.currency || 'EUR');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(profile.displayName || '');
    setBrandName(profile.brandName || '');
    setNiche(profile.niche || '');
    setTargetAudience(profile.targetAudience || '');
    setBio(profile.bio || '');
    setAffiliateUrl(profile.affiliateUrl || '');
    setPaymentLink(profile.paymentLink || '');
    setContactEmail(profile.contactEmail || '');
    setMonthlyGoal(String(profile.monthlyGoal ?? 1000));
    setCurrency(profile.currency || 'EUR');
  }, [profile]);

  useEffect(() => {
    const qPosts = query(collection(db, 'users', userId, 'socialPosts'), where('ownerId', '==', userId), limit(60));
    const unsubPosts = onSnapshot(qPosts, (snap) => {
      const list: SocialPostDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || userId),
            network: (data.network as SocialNetwork) || 'LinkedIn',
            title: String(data.title || ''),
            content: String(data.content || ''),
            hashtags: data.hashtags ? String(data.hashtags) : '',
            scheduledDate: data.scheduledDate ? String(data.scheduledDate) : '',
            status: (data.status as 'draft' | 'approved' | 'published') || 'draft',
            createdAtMs: timestampToMs(data.createdAt),
            updatedAtMs: timestampToMs(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      setPosts(list);
    });

    const qRev = query(collection(db, 'users', userId, 'revenueEntries'), where('ownerId', '==', userId), limit(100));
    const unsubRev = onSnapshot(qRev, (snap) => {
      const list: RevenueEntryDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || userId),
            label: String(data.label || ''),
            channel: (data.channel as RevenueChannel) || 'Affiliation',
            amount: Number(data.amount || 0),
            currency: (data.currency as CurrencyCode) || 'EUR',
            entryDate: String(data.entryDate || ''),
            createdAtMs: timestampToMs(data.createdAt),
          };
        })
        .sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.createdAtMs - a.createdAtMs);
      setEntries(list);
    });

    return () => {
      unsubPosts();
      unsubRev();
    };
  }, [userId]);

  const activeCurrency: CurrencyCode = profile.currency || currency || 'EUR';
  const totalRevenue = useMemo(
    () => entries.reduce((sum, e) => sum + (e.currency === activeCurrency ? e.amount : e.amount), 0),
    [entries, activeCurrency]
  );
  const goalNum = Math.max(0, Number(profile.monthlyGoal ?? 1000));
  const goalPct = goalNum > 0 ? Math.min(100, Math.round((totalRevenue / goalNum) * 100)) : 0;

  const channelChartData = useMemo(() => {
    const map = new Map<RevenueChannel, number>();
    for (const c of CHANNELS) map.set(c, 0);
    for (const e of entries) {
      map.set(e.channel, (map.get(e.channel) || 0) + e.amount);
    }
    return CHANNELS.map((c) => ({
      name: c.replace('Produit numérique', 'Produit').replace('Contenu sponsorisé', 'Sponsor'),
      total: Math.round((map.get(c) || 0) * 100) / 100,
    }));
  }, [entries]);

  const handleGeneratePost = async () => {
    if (!topic.trim() || genBusy) return;
    setGenBusy(true);
    setPostError(null);
    try {
      const resp = await fetch('/api/monetization/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          network,
          topic: topic.trim(),
          goal: goal.trim(),
          profile: {
            brandName: profile.brandName,
            niche: profile.niche,
            targetAudience: profile.targetAudience,
            bio: profile.bio,
            affiliateUrl: profile.affiliateUrl,
            paymentLink: profile.paymentLink,
          },
        }),
      });
      const data = (await resp.json()) as {
        title?: string;
        content?: string;
        hashtags?: string;
        queued?: boolean;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Échec de génération');
      if (data.queued) {
        setPostError(data.content || 'Fournisseurs occupés : requête placée en file de reprise.');
        return;
      }

      await addDoc(collection(db, 'users', userId, 'socialPosts'), {
        ownerId: userId,
        network,
        title: String(data.title || `${network} — ${topic.slice(0, 48)}`).slice(0, 155),
        content: String(data.content || '').slice(0, 7900),
        hashtags: String(data.hashtags || '').slice(0, 390),
        scheduledDate: new Date().toISOString().slice(0, 10),
        status: 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTopic('');
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Erreur génération de post.');
    } finally {
      setGenBusy(false);
    }
  };

  const transitionPostStatus = async (post: SocialPostDoc, next: 'draft' | 'approved' | 'published') => {
    const ref = doc(db, 'users', userId, 'socialPosts', post.id);
    if (post.status === 'draft' && next === 'approved') {
      await updateDoc(ref, {
        status: 'approved',
        scheduledDate: post.scheduledDate || new Date().toISOString().slice(0, 10),
        updatedAt: serverTimestamp(),
      });
    } else if (post.status === 'approved' && (next === 'draft' || next === 'published')) {
      await updateDoc(ref, {
        status: next,
        updatedAt: serverTimestamp(),
      });
    }
  };

  const handleAddRevenue = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(revAmount.replace(',', '.'));
    if (!revLabel.trim() || !Number.isFinite(numeric) || numeric < 0 || revBusy) return;
    setRevBusy(true);
    try {
      await addDoc(collection(db, 'users', userId, 'revenueEntries'), {
        ownerId: userId,
        label: revLabel.trim().slice(0, 138),
        channel: revChannel,
        amount: Math.min(100_000_000, Math.round(numeric * 100) / 100),
        currency: activeCurrency,
        entryDate: revDate || new Date().toISOString().slice(0, 10),
        createdAt: serverTimestamp(),
      });
      setRevLabel('');
      setRevAmount('');
    } finally {
      setRevBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    if (affiliateUrl.trim() && !isSafeHttpUrl(affiliateUrl)) {
      setProfileNotice('Le lien d’affiliation doit commencer par https:// ou http://.');
      return;
    }
    if (paymentLink.trim() && !isSafeHttpUrl(paymentLink)) {
      setProfileNotice('Le lien de paiement doit commencer par https:// ou http://.');
      return;
    }
    const parsedGoal = Math.max(0, Math.min(100_000_000, Number(monthlyGoal) || 0));
    setSavingProfile(true);
    try {
      const payload = {
        displayName: (displayName.trim() || 'Utilisateur').slice(0, 118),
        brandName: brandName.trim().slice(0, 118),
        niche: niche.trim().slice(0, 138),
        targetAudience: targetAudience.trim().slice(0, 238),
        bio: bio.trim().slice(0, 790),
        affiliateUrl: affiliateUrl.trim().slice(0, 490),
        paymentLink: paymentLink.trim().slice(0, 490),
        contactEmail: contactEmail.trim().slice(0, 178),
        monthlyGoal: parsedGoal,
        currency,
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'users', userId), payload);
      onProfileSaved({ ...payload });
      setProfileNotice('Profil créateur sauvegardé en toute confidentialité.');
      window.setTimeout(() => setProfileNotice(null), 2600);
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Échec de sauvegarde.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCopyPost = async (post: SocialPostDoc) => {
    const full = `${post.content}${post.hashtags ? `\n\n${post.hashtags}` : ''}`;
    try {
      await navigator.clipboard.writeText(full);
      setCopiedId(post.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === post.id ? null : prev)), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="text-xs font-mono text-ink-subtle">VALIDATION HUMAINE · COFFRE PRIVÉ FIRESTORE</p>
            <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-tight mt-1">
              Monétisation & Posts sociaux
            </h1>
          </div>
          <div className="flex items-center gap-1">
            {[
              { id: 'posts', label: `Posts & Produits (${posts.length})` },
              { id: 'revenue', label: 'Suivi revenus' },
              { id: 'profile', label: 'Profil créateur' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as 'posts' | 'revenue' | 'profile')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  subTab === t.id ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
            <p className="text-xs text-ink-subtle">Revenus enregistrés</p>
            <p className="font-mono text-xl font-medium tabular-nums">{formatMoney(totalRevenue, activeCurrency)}</p>
          </div>
          <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
            <p className="text-xs text-ink-subtle">Objectif mensuel</p>
            <p className="font-mono text-xl font-medium tabular-nums">
              {formatMoney(goalNum, activeCurrency)} <span className="text-xs text-ink-muted">({goalPct} %)</span>
            </p>
          </div>
          <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
            <p className="text-xs text-ink-subtle">Brouillons / Approuvés</p>
            <p className="font-mono text-xl font-medium tabular-nums">
              {posts.filter((p) => p.status === 'draft').length} / {posts.filter((p) => p.status === 'approved').length}
            </p>
          </div>
          <div className="bg-surface border border-line rounded-xl p-4 space-y-1">
            <p className="text-xs text-ink-subtle">Contenus publiés</p>
            <p className="font-mono text-xl font-medium tabular-nums">
              {posts.filter((p) => p.status === 'published').length}
            </p>
          </div>
        </div>

        {subTab === 'posts' && (
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-surface border border-line rounded-xl p-5 space-y-4 h-fit">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-medium">Générer un contenu</h2>
                <p className="text-xs text-ink-subtle">
                  Intègre automatiquement votre marque, votre niche et vos liens du profil créateur.
                </p>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-muted block">Canal ou format</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {NETWORKS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNetwork(n)}
                      className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors text-left ${
                        network === n ? 'border-ink bg-ink text-canvas' : 'border-line text-ink-muted hover:text-ink'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-goal" className="text-xs font-medium text-ink-muted">
                  Objectif de monétisation
                </label>
                <input
                  id="post-goal"
                  type="text"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink focus:outline-none focus:border-ink"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-topic" className="text-xs font-medium text-ink-muted">
                  Sujet, offre ou produit numérique
                </label>
                <textarea
                  id="post-topic"
                  rows={4}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Ex. 3 automatisations IA concrètes pour aider les commerçants locaux à gagner 5 h par semaine…"
                  className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-ink resize-none"
                />
              </div>

              <button
                type="button"
                disabled={genBusy || !topic.trim()}
                onClick={() => void handleGeneratePost()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-45"
              >
                {genBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {genBusy ? 'Rédaction…' : 'Créer le brouillon'}
              </button>

              {postError && <p className="text-xs text-err">{postError}</p>}
            </div>

            <div className="lg:col-span-8 space-y-3">
              {posts.length === 0 ? (
                <div className="bg-surface border border-line rounded-xl p-10 text-center space-y-2">
                  <p className="text-sm font-medium">Aucun post ou plan produit enregistré</p>
                  <p className="text-xs text-ink-subtle">
                    Rédigez votre premier brouillon à gauche, approuvez-le puis copiez-le vers votre réseau.
                  </p>
                </div>
              ) : (
                posts.map((post) => {
                  const statusLabel =
                    post.status === 'published' ? 'Publié · verrouillé' : post.status === 'approved' ? 'Approuvé' : 'Brouillon';
                  const statusColor =
                    post.status === 'published' ? 'text-ok' : post.status === 'approved' ? 'text-accent' : 'text-warn';
                  return (
                    <article key={post.id} className="bg-surface border border-line rounded-xl p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <p className="text-xs font-mono text-ink-subtle tabular-nums">
                            {post.network} · <span className={statusColor}>{statusLabel}</span>
                            {post.scheduledDate && <span> · {post.scheduledDate}</span>}
                          </p>
                          <h3 className="font-display text-lg font-medium leading-snug">{post.title}</h3>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyPost(post)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line text-xs text-ink-muted hover:text-ink"
                          >
                            {copiedId === post.id ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedId === post.id ? 'Copié' : 'Copier'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteDoc(doc(db, 'users', userId, 'socialPosts', post.id))}
                            className="p-1.5 text-ink-subtle hover:text-err"
                            aria-label="Supprimer le post"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{post.content}</p>
                      {post.hashtags && <p className="text-xs font-mono text-ink-subtle">{post.hashtags}</p>}

                      <div className="pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
                        {post.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => void transitionPostStatus(post, 'approved')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent text-accent-ink text-xs font-medium hover:bg-accent-hover"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approuver le brouillon
                          </button>
                        )}
                        {post.status === 'approved' && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void transitionPostStatus(post, 'published')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-ink text-canvas text-xs font-medium hover:opacity-90"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Marquer comme publié
                            </button>
                            <button
                              type="button"
                              onClick={() => void transitionPostStatus(post, 'draft')}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-line text-xs text-ink-muted hover:text-ink"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Revenir en brouillon
                            </button>
                          </div>
                        )}
                        {post.status === 'published' && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-ok font-medium">
                            <Lock className="w-3.5 h-3.5" />
                            Archivé comme publié (état protégé par Firestore)
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>
        )}

        {subTab === 'revenue' && (
          <div className="grid lg:grid-cols-12 gap-6">
            <form onSubmit={handleAddRevenue} className="lg:col-span-4 bg-surface border border-line rounded-xl p-5 space-y-4 h-fit">
              <h2 className="font-display text-lg font-medium">Ajouter un revenu</h2>
              <div className="space-y-1.5">
                <label htmlFor="rev-label" className="text-xs font-medium text-ink-muted">
                  Libellé
                </label>
                <input
                  id="rev-label"
                  required
                  type="text"
                  value={revLabel}
                  onChange={(e) => setRevLabel(e.target.value)}
                  placeholder="Ex. Vente guide Notion IA"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="rev-channel" className="text-xs font-medium text-ink-muted">
                  Canal
                </label>
                <select
                  id="rev-channel"
                  value={revChannel}
                  onChange={(e) => setRevChannel(e.target.value as RevenueChannel)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink focus:outline-none focus:border-ink"
                >
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="rev-amount" className="text-xs font-medium text-ink-muted">
                    Montant ({activeCurrency})
                  </label>
                  <input
                    id="rev-amount"
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={revAmount}
                    onChange={(e) => setRevAmount(e.target.value)}
                    placeholder="49"
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink focus:outline-none focus:border-ink"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="rev-date" className="text-xs font-medium text-ink-muted">
                    Date
                  </label>
                  <input
                    id="rev-date"
                    required
                    type="date"
                    value={revDate}
                    onChange={(e) => setRevDate(e.target.value)}
                    className="w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs font-mono text-ink focus:outline-none focus:border-ink"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={revBusy}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Enregistrer
              </button>
            </form>

            <div className="lg:col-span-8 space-y-5">
              <div className="bg-surface border border-line rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">Progression vers l’objectif mensuel</span>
                  <span className="font-mono tabular-nums text-ink-muted">{goalPct} %</span>
                </div>
                <div className="h-2 rounded-full bg-surface-subtle overflow-hidden">
                  <div className="h-full bg-accent transition-all duration-300" style={{ width: `${goalPct}%` }} />
                </div>
                <div className="h-48 pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={channelChartData} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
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
                      <Bar dataKey="total" fill="var(--brand-accent)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-surface border border-line rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-line text-ink-subtle text-left">
                        <th className="px-4 py-2.5 font-medium">Date</th>
                        <th className="px-4 py-2.5 font-medium">Libellé</th>
                        <th className="px-4 py-2.5 font-medium">Canal</th>
                        <th className="px-4 py-2.5 font-medium text-right">Montant</th>
                        <th className="px-4 py-2.5 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {entries.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-ink-subtle">
                            Aucune entrée de revenu enregistrée.
                          </td>
                        </tr>
                      ) : (
                        entries.map((e) => (
                          <tr key={e.id} className="hover:bg-surface-subtle/40">
                            <td className="px-4 py-2.5 font-mono text-ink-subtle tabular-nums whitespace-nowrap">{e.entryDate}</td>
                            <td className="px-4 py-2.5 font-medium text-ink">{e.label}</td>
                            <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">{e.channel}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums whitespace-nowrap">
                              {formatMoney(e.amount, e.currency)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => void deleteDoc(doc(db, 'users', userId, 'revenueEntries', e.id))}
                                className="text-ink-subtle hover:text-err"
                                aria-label="Supprimer le revenu"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {subTab === 'profile' && (
          <form onSubmit={handleSaveProfile} className="max-w-2xl bg-surface border border-line rounded-xl p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-medium">Coffre profil créateur & monétisation</h2>
              <p className="text-xs text-ink-subtle">
                Données strictement privées (accessibles uniquement par votre compte vérifié). N’y saisissez jamais de mot
                de passe ou de numéro de carte bancaire.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="prof-name" className="text-xs font-medium text-ink-muted">
                  Nom affiché
                </label>
                <input
                  id="prof-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-brand" className="text-xs font-medium text-ink-muted">
                  Nom de marque / projet
                </label>
                <input
                  id="prof-brand"
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="Ex. Kevin Digital Studio"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-niche" className="text-xs font-medium text-ink-muted">
                  Niche principale
                </label>
                <input
                  id="prof-niche"
                  type="text"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  placeholder="Ex. Automatisation IA, apps mobiles"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-aud" className="text-xs font-medium text-ink-muted">
                  Audience cible
                </label>
                <input
                  id="prof-aud"
                  type="text"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  placeholder="Ex. Freelances et PME francophones"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prof-bio" className="text-xs font-medium text-ink-muted">
                Bio / proposition de valeur
              </label>
              <textarea
                id="prof-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Décrivez votre ton éditorial et ce que vous proposez…"
                className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-ink focus:outline-none focus:border-ink resize-none"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="prof-aff" className="text-xs font-medium text-ink-muted">
                  Lien d’affiliation (https://)
                </label>
                <input
                  id="prof-aff"
                  type="url"
                  value={affiliateUrl}
                  onChange={(e) => setAffiliateUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-pay" className="text-xs font-medium text-ink-muted">
                  Lien boutique / paiement (Stripe, Gumroad…)
                </label>
                <input
                  id="prof-pay"
                  type="url"
                  value={paymentLink}
                  onChange={(e) => setPaymentLink(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-email" className="text-xs font-medium text-ink-muted">
                  Email professionnel public
                </label>
                <input
                  id="prof-email"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="contact@exemple.com"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <label htmlFor="prof-goal" className="text-xs font-medium text-ink-muted">
                    Objectif / mois
                  </label>
                  <input
                    id="prof-goal"
                    type="number"
                    min="0"
                    value={monthlyGoal}
                    onChange={(e) => setMonthlyGoal(e.target.value)}
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink focus:outline-none focus:border-ink"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="prof-cur" className="text-xs font-medium text-ink-muted">
                    Devise
                  </label>
                  <select
                    id="prof-cur"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs font-mono text-ink focus:outline-none focus:border-ink"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingProfile ? 'Enregistrement…' : 'Enregistrer le profil'}
              </button>
              {profileNotice && <p className="text-xs text-ink-muted">{profileNotice}</p>}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
