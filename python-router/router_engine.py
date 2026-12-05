"""
Kevin IA — Module de routage LLM résilient (Python / FastAPI).

Fonctionnalités :
- Liste ordonnée de fournisseurs gratuits officiels compatibles OpenAI
  (clés chargées uniquement depuis les variables d'environnement).
- Découverte dynamique des modèles `:free` actifs sur OpenRouter (sans clé requise).
- Rotation propre entre plusieurs de vos propres clés (séparées par virgules).
- Bascule automatique (fallback) sur HTTP 429 (Rate Limit), 503 (surcharge),
  expiration après 15 secondes ou erreur réseau — sans jamais faire planter le service.
- Circuit Breaker (mise en pause temporaire d'un fournisseur saturé).
- Journalisation structurée (logs) de chaque tentative, latence et raison de bascule.
- Plan B ultime si tous les fournisseurs cloud échouent :
  1) Cache local de réponses récentes
  2) Endpoint local compatible OpenAI (ex: Ollama)
  3) File de reprise différée (retry queue) avec rapport détaillé.
"""

from __future__ import annotations

import hashlib
import logging
import os
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

import httpx

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | kevin-router | %(message)s",
)
logger = logging.getLogger("kevin_ia.router")

TaskMode = Literal["general", "code", "vision", "reasoning", "search"]

REQUEST_TIMEOUT_SECONDS = 15.0
COOLDOWN_SECONDS_429 = 60.0
COOLDOWN_SECONDS_503 = 30.0
COOLDOWN_SECONDS_TIMEOUT = 25.0
CACHE_TTL_SECONDS = 600.0
MAX_LOG_ENTRIES = 200
MAX_RETRY_QUEUE = 50


@dataclass
class ProviderConfig:
    id: str
    name: str
    base_url: str
    model: str
    env_key: str
    env_keys_multi: str = ""
    supports_vision: bool = False
    specialties: tuple[TaskMode, ...] = ("general", "code", "reasoning")
    extra_headers: dict[str, str] = field(default_factory=dict)
    requires_key: bool = True
    is_local: bool = False


@dataclass
class AttemptRecord:
    provider_id: str
    provider_name: str
    model: str
    status: Literal["success", "fallback", "skipped", "error"]
    http_code: int | None
    latency_ms: int
    reason: str
    timestamp: str


@dataclass
class RoutingLogEntry:
    id: str
    timestamp: str
    mode: TaskMode
    outcome: Literal["success", "cache", "local", "queued", "failed"]
    provider_used: str | None
    model_used: str | None
    total_latency_ms: int
    fallback_count: int
    prompt_preview: str
    attempts: list[dict[str, Any]]


def _load_keys(single_env: str, multi_env: str = "") -> list[str]:
    keys: list[str] = []
    if multi_env:
        raw_multi = os.getenv(multi_env, "").strip()
        if raw_multi:
            keys.extend([k.strip() for k in raw_multi.split(",") if k.strip()])
    raw_single = os.getenv(single_env, "").strip()
    if raw_single and raw_single not in keys:
        keys.insert(0, raw_single)
    return keys


class ResilientLlmRouter:
    """Routeur LLM asynchrone avec fallback ordonné, circuit breaker et cache."""

    def __init__(self) -> None:
        self.providers: list[ProviderConfig] = [
            ProviderConfig(
                id="openrouter-auto",
                name="OpenRouter Free Auto",
                base_url="https://openrouter.ai/api/v1",
                model="openrouter/free",
                env_key="OPENROUTER_API_KEY",
                env_keys_multi="OPENROUTER_API_KEYS",
                supports_vision=True,
                specialties=("general", "code", "vision", "reasoning"),
                extra_headers={
                    "HTTP-Referer": os.getenv("APP_URL", "https://kevin-ia.local"),
                    "X-Title": "Kevin IA Studio",
                },
            ),
            ProviderConfig(
                id="gemini-openai",
                name="Google Gemini Free (OpenAI compat.)",
                base_url="https://generativelanguage.googleapis.com/v1beta/openai",
                model="gemini-4-hydrogen",
                env_key="GEMINI_API_KEY",
                supports_vision=True,
                specialties=("general", "code", "vision", "reasoning", "search"),
            ),
            ProviderConfig(
                id="groq-free",
                name="Groq Free Tier",
                base_url="https://api.groq.com/openai/v1",
                model="llama-3.3-70b-versatile",
                env_key="GROQ_API_KEY",
                env_keys_multi="GROQ_API_KEYS",
                supports_vision=False,
                specialties=("general", "code", "reasoning"),
            ),
            ProviderConfig(
                id="cerebras-free",
                name="Cerebras Free Tier",
                base_url="https://api.cerebras.ai/v1",
                model="llama3.1-8b",
                env_key="CEREBRAS_API_KEY",
                supports_vision=False,
                specialties=("general", "code"),
            ),
            ProviderConfig(
                id="mistral-free",
                name="Mistral La Plateforme Free",
                base_url="https://api.mistral.ai/v1",
                model="mistral-small-latest",
                env_key="MISTRAL_API_KEY",
                supports_vision=False,
                specialties=("general", "code", "reasoning"),
            ),
            ProviderConfig(
                id="github-models",
                name="GitHub Models Free",
                base_url="https://models.inference.ai.azure.com",
                model="gpt-4o-mini",
                env_key="GITHUB_MODELS_TOKEN",
                supports_vision=True,
                specialties=("general", "code", "vision"),
            ),
            ProviderConfig(
                id="sambanova-free",
                name="SambaNova Cloud Free",
                base_url="https://api.sambanova.ai/v1",
                model="Meta-Llama-3.1-70B-Instruct",
                env_key="SAMBANOVA_API_KEY",
                supports_vision=False,
                specialties=("general", "reasoning"),
            ),
            ProviderConfig(
                id="huggingface-free",
                name="Hugging Face Free Inference",
                base_url="https://router.huggingface.co/v1",
                model="Qwen/Qwen2.5-72B-Instruct",
                env_key="HF_API_TOKEN",
                supports_vision=False,
                specialties=("general", "code", "reasoning"),
            ),
        ]

        ollama_url = os.getenv("OLLAMA_BASE_URL", "").strip().rstrip("/")
        if ollama_url:
            self.providers.append(
                ProviderConfig(
                    id="ollama-local",
                    name="Ollama Local (Secours ultime)",
                    base_url=f"{ollama_url}/v1" if not ollama_url.endswith("/v1") else ollama_url,
                    model=os.getenv("OLLAMA_MODEL", "llama3.2"),
                    env_key="",
                    requires_key=False,
                    is_local=True,
                    specialties=("general", "code", "reasoning"),
                )
            )

        self.cooldown_until: dict[str, float] = {}
        self.key_cursor: dict[str, int] = {}
        self.stats: dict[str, dict[str, Any]] = {
            p.id: {"success": 0, "failures": 0, "last_latency_ms": None, "last_error": None}
            for p in self.providers
        }
        self.logs: deque[RoutingLogEntry] = deque(maxlen=MAX_LOG_ENTRIES)
        self.response_cache: dict[str, tuple[float, str, str, str]] = {}
        self.retry_queue: deque[dict[str, Any]] = deque(maxlen=MAX_RETRY_QUEUE)
        self.openrouter_free_models: list[dict[str, Any]] = []
        self.openrouter_synced_at: float = 0.0

    def _now_iso(self) -> str:
        return datetime.now(timezone.utc).isoformat()

    def _cache_key(self, mode: TaskMode, messages: list[dict[str, Any]]) -> str:
        raw = f"{mode}::{messages!r}".encode("utf-8", errors="ignore")
        return hashlib.sha256(raw).hexdigest()

    async def sync_openrouter_free_models(self, force: bool = False) -> list[dict[str, Any]]:
        """Interroge le catalogue public OpenRouter pour lister les modèles `:free` actifs."""
        if not force and self.openrouter_free_models and (time.time() - self.openrouter_synced_at < 900):
            return self.openrouter_free_models

        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get("https://openrouter.ai/api/v1/models")
                resp.raise_for_status()
                payload = resp.json()
                models = payload.get("data", [])
                free_list: list[dict[str, Any]] = []
                for m in models:
                    mid = str(m.get("id", ""))
                    pricing = m.get("pricing") or {}
                    is_zero = str(pricing.get("prompt", "1")) in ("0", "0.0") and str(
                        pricing.get("completion", "1")
                    ) in ("0", "0.0")
                    if mid.endswith(":free") or mid == "openrouter/free" or is_zero:
                        arch = m.get("architecture") or {}
                        free_list.append(
                            {
                                "id": mid,
                                "name": m.get("name", mid),
                                "context_length": m.get("context_length", 0),
                                "modality": arch.get("modality", "text->text"),
                            }
                        )
                self.openrouter_free_models = free_list[:80]
                self.openrouter_synced_at = time.time()
                logger.info("Synchronisé %d modèles gratuits depuis OpenRouter.", len(self.openrouter_free_models))
        except Exception as exc:
            logger.warning("Impossible de synchroniser le catalogue OpenRouter : %s", exc)
        return self.openrouter_free_models

    def _next_api_key(self, provider: ProviderConfig) -> str | None:
        if not provider.requires_key:
            return "ollama-local"
        keys = _load_keys(provider.env_key, provider.env_keys_multi)
        if not keys:
            return None
        idx = self.key_cursor.get(provider.id, 0) % len(keys)
        self.key_cursor[provider.id] = idx + 1
        return keys[idx]

    def _ordered_providers(self, mode: TaskMode, has_media: bool) -> list[ProviderConfig]:
        def sort_key(p: ProviderConfig) -> tuple[int, int, int]:
            local_penalty = 1 if p.is_local else 0
            media_penalty = 0 if (not has_media or p.supports_vision) else 1
            spec_penalty = 0 if mode in p.specialties else 1
            return (local_penalty, media_penalty, spec_penalty)

        return sorted(self.providers, key=sort_key)

    def reset_circuit_breakers(self) -> None:
        self.cooldown_until.clear()
        logger.info("Tous les circuit breakers ont été réinitialisés.")

    async def complete(
        self,
        messages: list[dict[str, Any]],
        mode: TaskMode = "general",
        has_media: bool = False,
        preferred_openrouter_model: str | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        attempts: list[AttemptRecord] = []
        prompt_preview = ""
        for msg in reversed(messages):
            if msg.get("role") == "user":
                content = msg.get("content", "")
                prompt_preview = content[:110] if isinstance(content, str) else "[Multimodal]"
                break

        ordered = self._ordered_providers(mode, has_media)
        now = time.time()

        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            for provider in ordered:
                if has_media and not provider.supports_vision:
                    continue

                cooldown_exp = self.cooldown_until.get(provider.id, 0.0)
                if cooldown_exp > now:
                    rem = int(cooldown_exp - now)
                    attempts.append(
                        AttemptRecord(
                            provider_id=provider.id,
                            provider_name=provider.name,
                            model=provider.model,
                            status="skipped",
                            http_code=None,
                            latency_ms=0,
                            reason=f"Circuit breaker actif ({rem}s restantes)",
                            timestamp=self._now_iso(),
                        )
                    )
                    continue

                api_key = self._next_api_key(provider)
                if not api_key:
                    attempts.append(
                        AttemptRecord(
                            provider_id=provider.id,
                            provider_name=provider.name,
                            model=provider.model,
                            status="skipped",
                            http_code=None,
                            latency_ms=0,
                            reason=f"Variable {provider.env_key} non configurée",
                            timestamp=self._now_iso(),
                        )
                    )
                    continue

                model_name = (
                    preferred_openrouter_model
                    if (provider.id == "openrouter-auto" and preferred_openrouter_model)
                    else provider.model
                )

                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    **provider.extra_headers,
                }
                body = {"model": model_name, "messages": messages}
                t0 = time.perf_counter()

                try:
                    resp = await client.post(
                        f"{provider.base_url}/chat/completions",
                        headers=headers,
                        json=body,
                    )
                    latency_ms = int((time.perf_counter() - t0) * 1000)

                    if resp.status_code == 200:
                        data = resp.json()
                        text = (
                            data.get("choices", [{}])[0]
                            .get("message", {})
                            .get("content", "")
                            .strip()
                        )
                        if text:
                            st = self.stats[provider.id]
                            st["success"] += 1
                            st["last_latency_ms"] = latency_ms
                            st["last_error"] = None
                            attempts.append(
                                AttemptRecord(
                                    provider_id=provider.id,
                                    provider_name=provider.name,
                                    model=model_name,
                                    status="success",
                                    http_code=200,
                                    latency_ms=latency_ms,
                                    reason="Réponse valide",
                                    timestamp=self._now_iso(),
                                )
                            )
                            fallback_count = sum(1 for a in attempts if a.status == "fallback")
                            outcome = "local" if provider.is_local else "success"
                            total_ms = int((time.perf_counter() - started) * 1000)

                            ck = self._cache_key(mode, messages)
                            self.response_cache[ck] = (time.time() + CACHE_TTL_SECONDS, text, provider.name, model_name)

                            self._record_log(
                                mode, outcome, provider.name, model_name, total_ms, fallback_count, prompt_preview, attempts
                            )
                            logger.info(
                                "OK via %s (%s) en %dms | bascules=%d",
                                provider.name,
                                model_name,
                                latency_ms,
                                fallback_count,
                            )
                            return {
                                "ok": True,
                                "outcome": outcome,
                                "text": text,
                                "provider": provider.name,
                                "model": model_name,
                                "latency_ms": total_ms,
                                "fallback_count": fallback_count,
                                "attempts": [a.__dict__ for a in attempts],
                            }

                    # Gestion explicite HTTP 429 (quota) / 503 (surcharge) / autres erreurs
                    code = resp.status_code
                    if code == 429:
                        self.cooldown_until[provider.id] = time.time() + COOLDOWN_SECONDS_429
                        reason = f"HTTP 429 Quota atteint → pause {int(COOLDOWN_SECONDS_429)}s, bascule"
                    elif code == 503:
                        self.cooldown_until[provider.id] = time.time() + COOLDOWN_SECONDS_503
                        reason = f"HTTP 503 Surcharge serveur → pause {int(COOLDOWN_SECONDS_503)}s, bascule"
                    else:
                        reason = f"HTTP {code} → bascule vers le fournisseur suivant"

                    st = self.stats[provider.id]
                    st["failures"] += 1
                    st["last_latency_ms"] = latency_ms
                    st["last_error"] = reason
                    logger.warning("Bascule depuis %s : %s", provider.name, reason)
                    attempts.append(
                        AttemptRecord(
                            provider_id=provider.id,
                            provider_name=provider.name,
                            model=model_name,
                            status="fallback",
                            http_code=code,
                            latency_ms=latency_ms,
                            reason=reason,
                            timestamp=self._now_iso(),
                        )
                    )

                except httpx.TimeoutException:
                    latency_ms = int((time.perf_counter() - t0) * 1000)
                    self.cooldown_until[provider.id] = time.time() + COOLDOWN_SECONDS_TIMEOUT
                    reason = f"Timeout > {int(REQUEST_TIMEOUT_SECONDS)}s → bascule immédiate"
                    self.stats[provider.id]["failures"] += 1
                    self.stats[provider.id]["last_error"] = reason
                    logger.warning("Timeout sur %s (%dms)", provider.name, latency_ms)
                    attempts.append(
                        AttemptRecord(
                            provider_id=provider.id,
                            provider_name=provider.name,
                            model=model_name,
                            status="fallback",
                            http_code=408,
                            latency_ms=latency_ms,
                            reason=reason,
                            timestamp=self._now_iso(),
                        )
                    )
                except Exception as exc:
                    latency_ms = int((time.perf_counter() - t0) * 1000)
                    reason = f"Erreur réseau : {exc.__class__.__name__}"
                    self.stats[provider.id]["failures"] += 1
                    self.stats[provider.id]["last_error"] = reason
                    logger.warning("Erreur sur %s : %s", provider.name, reason)
                    attempts.append(
                        AttemptRecord(
                            provider_id=provider.id,
                            provider_name=provider.name,
                            model=model_name,
                            status="fallback",
                            http_code=None,
                            latency_ms=latency_ms,
                            reason=reason,
                            timestamp=self._now_iso(),
                        )
                    )

        # === PLAN B ULTIME : Cache récent ===
        ck = self._cache_key(mode, messages)
        cached = self.response_cache.get(ck)
        total_ms = int((time.perf_counter() - started) * 1000)
        fallback_count = sum(1 for a in attempts if a.status == "fallback")

        if cached and cached[0] > time.time():
            _, cached_text, cached_provider, cached_model = cached
            self._record_log(
                mode, "cache", f"{cached_provider} (Cache)", cached_model, total_ms, fallback_count, prompt_preview, attempts
            )
            return {
                "ok": True,
                "outcome": "cache",
                "text": cached_text,
                "provider": f"{cached_provider} (Cache de secours)",
                "model": cached_model,
                "latency_ms": total_ms,
                "fallback_count": fallback_count,
                "attempts": [a.__dict__ for a in attempts],
            }

        # === PLAN B ULTIME : File de reprise différée (retry queue) ===
        ticket_id = f"retry-{int(time.time() * 1000)}"
        self.retry_queue.append(
            {
                "ticket_id": ticket_id,
                "created_at": self._now_iso(),
                "mode": mode,
                "prompt_preview": prompt_preview,
            }
        )
        self._record_log(mode, "queued", None, None, total_ms, fallback_count, prompt_preview, attempts)
        return {
            "ok": False,
            "outcome": "queued",
            "ticket_id": ticket_id,
            "error": (
                "Tous les fournisseurs gratuits configurés sont momentanément saturés ou indisponibles. "
                "Votre requête a été placée en file de reprise."
            ),
            "retry_after_seconds": 30,
            "latency_ms": total_ms,
            "fallback_count": fallback_count,
            "attempts": [a.__dict__ for a in attempts],
        }

    def _record_log(
        self,
        mode: TaskMode,
        outcome: Literal["success", "cache", "local", "queued", "failed"],
        provider_used: str | None,
        model_used: str | None,
        total_latency_ms: int,
        fallback_count: int,
        prompt_preview: str,
        attempts: list[AttemptRecord],
    ) -> None:
        entry = RoutingLogEntry(
            id=f"log-{int(time.time() * 1000)}-{len(self.logs)}",
            timestamp=self._now_iso(),
            mode=mode,
            outcome=outcome,
            provider_used=provider_used,
            model_used=model_used,
            total_latency_ms=total_latency_ms,
            fallback_count=fallback_count,
            prompt_preview=prompt_preview,
            attempts=[a.__dict__ for a in attempts],
        )
        self.logs.appendleft(entry)

    def get_status(self) -> dict[str, Any]:
        now = time.time()
        items = []
        for idx, p in enumerate(self.providers, start=1):
            keys = _load_keys(p.env_key, p.env_keys_multi) if p.requires_key else ["local"]
            rem = max(0, int(self.cooldown_until.get(p.id, 0.0) - now))
            st = self.stats[p.id]
            state = "cooldown" if rem > 0 else ("ready" if keys else "unconfigured")
            items.append(
                {
                    "priority": idx,
                    "id": p.id,
                    "name": p.name,
                    "base_url": p.base_url,
                    "model": p.model,
                    "env_key": p.env_key,
                    "configured_keys_count": len(keys) if p.requires_key else 1,
                    "supports_vision": p.supports_vision,
                    "is_local": p.is_local,
                    "state": state,
                    "cooldown_remaining_s": rem,
                    "success_count": st["success"],
                    "failure_count": st["failures"],
                    "last_latency_ms": st["last_latency_ms"],
                    "last_error": st["last_error"],
                }
            )
        return {
            "providers": items,
            "timeout_seconds": REQUEST_TIMEOUT_SECONDS,
            "cache_entries": len(self.response_cache),
            "retry_queue_size": len(self.retry_queue),
            "openrouter_free_count": len(self.openrouter_free_models),
        }
