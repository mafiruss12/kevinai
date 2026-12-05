# Kevin IA — Service de Routage LLM Résilient (Python FastAPI)

Ce service Python implémente la boucle de bascule automatique (`fallback`) entre vos fournisseurs gratuits officiels compatibles OpenAI :

- **OpenRouter Free** (`openrouter/free` + synchronisation temps réel des modèles `:free`)
- **Google Gemini Free Tier** (`gemini-4-hydrogen`)
- **Groq**, **Cerebras**, **Mistral**, **GitHub Models**, **SambaNova**, **Hugging Face Inference**
- **Plan B ultime** : Cache local, serveur **Ollama** auto-hébergé et file de reprise différée (*retry queue*).

## Démarrage rapide

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env
# Renseignez vos propres clés gratuites dans .env
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Pour relier l'application Web Kevin IA à ce service Python, définissez `PYTHON_ROUTER_URL=http://127.0.0.1:8000` dans les variables d'environnement du serveur.
