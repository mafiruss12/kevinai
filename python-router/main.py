"""
Kevin IA — Serveur HTTP FastAPI pour le module de routage LLM résilient.
Démarrage local : uvicorn main:app --host 0.0.0.0 --port 8000 --reload
"""

from __future__ import annotations

import os
from typing import Any, Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from router_engine import ResilientLlmRouter, TaskMode

load_dotenv()

app = FastAPI(
    title="Kevin IA — Resilient LLM Router",
    version="1.0.0",
    description="Routeur multi-fournisseurs gratuits avec fallback automatique (429 / 503 / timeout 15s).",
)

allowed_origin = os.getenv("APP_URL", "http://localhost:3000")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[allowed_origin, "http://localhost:3000"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
)

router = ResilientLlmRouter()


class ChatRequest(BaseModel):
    messages: list[dict[str, Any]] = Field(..., min_length=1, max_length=60)
    mode: TaskMode = "general"
    has_media: bool = False
    preferred_openrouter_model: str | None = None


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "kevin-ia-python-router", **router.get_status()}


@app.get("/v1/providers")
async def list_providers() -> dict[str, Any]:
    return router.get_status()


@app.get("/v1/openrouter/free-models")
async def list_openrouter_free(refresh: bool = False) -> dict[str, Any]:
    models = await router.sync_openrouter_free_models(force=refresh)
    return {"count": len(models), "models": models}


@app.post("/v1/chat")
async def chat_completion(req: ChatRequest) -> dict[str, Any]:
    result = await router.complete(
        messages=req.messages,
        mode=req.mode,
        has_media=req.has_media,
        preferred_openrouter_model=req.preferred_openrouter_model,
    )
    if not result["ok"]:
        raise HTTPException(status_code=503, detail=result)
    return result


@app.get("/v1/logs")
async def get_logs(limit: int = 50) -> dict[str, Any]:
    bounded = max(1, min(limit, 200))
    return {
        "logs": [entry.__dict__ for entry in list(router.logs)[:bounded]],
        "retry_queue": list(router.retry_queue),
    }


@app.post("/v1/circuit-breaker/reset")
async def reset_breakers() -> dict[str, Any]:
    router.reset_circuit_breakers()
    return {"ok": True, "message": "Circuit breakers réinitialisés."}


@app.post("/v1/benchmark")
async def run_benchmark() -> dict[str, Any]:
    """Lance 3 mini-épreuves réelles chronométrées contre le routeur actif."""
    suite: list[tuple[str, TaskMode, str]] = [
        ("Logique", "reasoning", "Réponds uniquement par le nombre exact : si 3 serveurs traitent 3 requêtes en 3s, combien de secondes faut-il à 9 serveurs pour 9 requêtes ?"),
        ("Code", "code", "Écris une fonction Python d'une ligne qui inverse une chaîne de caractères."),
        ("Synthèse FR", "general", "Résume en une seule phrase claire l'intérêt d'un circuit breaker pour une API IA."),
    ]
    results = []
    for label, mode, prompt in suite:
        res = await router.complete(
            messages=[{"role": "user", "content": prompt}],
            mode=mode,
        )
        results.append(
            {
                "test": label,
                "mode": mode,
                "ok": res["ok"],
                "provider": res.get("provider"),
                "model": res.get("model"),
                "latency_ms": res.get("latency_ms", 0),
                "fallback_count": res.get("fallback_count", 0),
                "excerpt": (res.get("text") or res.get("error", ""))[:180],
            }
        )
    passed = sum(1 for r in results if r["ok"])
    return {"passed": passed, "total": len(results), "results": results}
