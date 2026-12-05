import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Activity,
  Code2,
  Image as ImageIcon,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { auth, db, googleProvider, testFirestoreConnection } from './lib/firebase';
import type { OpenRouterFreeModel, ThemeMode, UserProfile, WorkspaceTab } from './types/kevin';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { ChatView } from './components/ChatView';
import { AppBuilderView } from './components/AppBuilderView';
import { MediaStudioView } from './components/MediaStudioView';
import { MonetizationView } from './components/MonetizationView';
import { HealthMonitorView } from './components/HealthMonitorView';

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'chat', label: 'Chat IA', shortLabel: 'Chat', icon: MessageSquare },
  { id: 'builder', label: 'App Builder', shortLabel: 'Builder', icon: Code2 },
  { id: 'media', label: 'Studio Média', shortLabel: 'Média', icon: ImageIcon },
  { id: 'monetization', label: 'Monétisation', shortLabel: 'Revenus', icon: TrendingUp },
  { id: 'health', label: 'État IA & Code', shortLabel: 'État IA', icon: Activity },
];

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('kevin-ia-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage access issues
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterFreeModel[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('kevin-ia-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshOpenRouter = useCallback(async (force = false) => {
    try {
      const resp = await fetch(`/api/router/openrouter-free${force ? '?refresh=1' : ''}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as { models?: OpenRouterFreeModel[] };
      if (Array.isArray(data.models)) {
        setOpenRouterModels(data.models);
      }
    } catch {
      // keep existing catalog
    }
  }, []);

  useEffect(() => {
    void testFirestoreConnection();
    void refreshOpenRouter(false);
  }, [refreshOpenRouter]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setProfile(null);
        setAuthReady(true);
        return;
      }
      try {
        const userRef = doc(db, 'users', fbUser.uid);
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.theme === 'dark' || data.theme === 'light') {
            setTheme(data.theme);
          }
        } else {
          const initialTheme = getInitialTheme();
          const newProfile: UserProfile = {
            ownerId: fbUser.uid,
            displayName: (fbUser.displayName || fbUser.email?.split('@')[0] || 'Créateur Kevin IA').slice(0, 118),
            brandName: '',
            niche: '',
            bio: '',
            targetAudience: '',
            affiliateUrl: '',
            paymentLink: '',
            contactEmail: (fbUser.email || '').slice(0, 178),
            theme: initialTheme,
            monthlyGoal: 1000,
            currency: 'EUR',
          };
          await setDoc(userRef, {
            ...newProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setProfile(newProfile);
        }
        setUser(fbUser);
      } catch (err) {
        console.error('[Kevin IA] Erreur initialisation profil Firestore:', err);
        setAuthError('Connexion réussie, mais impossible de charger le profil Firestore.');
        setUser(fbUser);
        setProfile({
          ownerId: fbUser.uid,
          displayName: fbUser.displayName || 'Utilisateur',
          theme: getInitialTheme(),
          currency: 'EUR',
          monthlyGoal: 1000,
        });
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user && profile) {
      setProfile({ ...profile, theme: next });
      void updateDoc(doc(db, 'users', user.uid), {
        theme: next,
        updatedAt: serverTimestamp(),
      }).catch(() => {
        // non-blocking theme sync
      });
    }
  };

  const handleSignInGoogle = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Fenêtre de connexion fermée avant la fin.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Le navigateur a bloqué la fenêtre Google. Autorisez les pop-ups pour ce site puis réessayez.');
      } else {
        setAuthError('Impossible de se connecter avec Google. Réessayez dans un instant.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('chat');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          <span>Initialisation de Kevin IA…</span>
        </div>
      </div>
    );
  }

  if (!user || !profile) {
    return (
      <ErrorBoundary>
        <AuthScreen
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onSignInGoogle={handleSignInGoogle}
          errorMessage={authError}
          busy={authBusy}
        />
      </ErrorBoundary>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  return (
    <ErrorBoundary>
      <div className="h-screen flex flex-col md:flex-row overflow-hidden bg-canvas text-ink">
        {/* Desktop minimal editorial sidebar */}
        <aside className="hidden md:flex w-56 lg:w-60 shrink-0 flex-col justify-between border-r border-line bg-surface">
          <div className="p-4 space-y-6">
            <div className="px-2 pt-1">
              <span className="font-display text-xl font-medium tracking-tight">Kevin IA</span>
              <p className="text-[11px] font-mono text-ink-subtle mt-0.5">Studio · Palier gratuit</p>
            </div>

            <nav className="space-y-0.5" aria-label="Navigation principale">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                      active
                        ? 'bg-surface-subtle text-ink font-medium'
                        : 'text-ink-muted hover:text-ink hover:bg-surface-subtle/60'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-accent' : 'text-ink-subtle'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="p-4 border-t border-line space-y-3">
            <button
              type="button"
              onClick={handleToggleTheme}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-line text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors"
            >
              <span>{theme === 'dark' ? 'Mode clair' : 'Mode sombre'}</span>
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <p className="text-xs font-medium text-ink truncate">{profile.displayName || user.displayName}</p>
                <p className="text-[11px] text-ink-subtle truncate">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="p-1.5 rounded-md text-ink-subtle hover:text-err hover:bg-surface-subtle transition-colors shrink-0"
                title="Se déconnecter"
                aria-label="Se déconnecter"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile top header */}
        <header className="md:hidden h-12 shrink-0 px-4 border-b border-line bg-surface flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-lg font-medium tracking-tight">Kevin IA</span>
            <span className="text-xs text-ink-subtle">· {activeNav.shortLabel}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleTheme}
              className="p-2 text-ink-muted hover:text-ink"
              aria-label="Changer de thème"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="p-2 text-ink-muted hover:text-err"
              aria-label="Se déconnecter"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main workspace viewport */}
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
          {activeTab === 'chat' && <ChatView userId={user.uid} openRouterModels={openRouterModels} />}
          {activeTab === 'builder' && <AppBuilderView userId={user.uid} />}
          {activeTab === 'media' && <MediaStudioView userId={user.uid} />}
          {activeTab === 'monetization' && (
            <MonetizationView
              userId={user.uid}
              profile={profile}
              onProfileSaved={(partial) => setProfile((prev) => (prev ? { ...prev, ...partial } : prev))}
            />
          )}
          {activeTab === 'health' && (
            <HealthMonitorView openRouterModels={openRouterModels} onRefreshOpenRouter={refreshOpenRouter} />
          )}
        </main>

        {/* Mobile bottom navigation bar */}
        <nav
          className="md:hidden h-14 shrink-0 border-t border-line bg-surface grid grid-cols-5"
          aria-label="Navigation mobile"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-accent' : 'text-ink-subtle'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </ErrorBoundary>
  );
}

export default App;
