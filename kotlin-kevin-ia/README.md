# Kevin IA — Module Mobile Android (Kotlin + Jetpack Compose)

Ce dossier est un **nouveau projet Android autonome** pour **Kevin IA**, entièrement séparé du projet KTP IPTV (`/android/`).

## Architecture
- **UI native** : Kotlin + Jetpack Compose + Material 3 (thème éditorial clair et sombre).
- **Écran de connexion animé** : Canvas orbital motion design 60 fps (`AnimatedLoginScreen`).
- **Réseau sécurisé** : `KevinIaApi.kt` (OkHttp + Coroutines) communique avec le serveur Kevin IA (Node.js Express port `3000` ou FastAPI Python `/python-router` port `8000`). **Aucune clé API secrète n'est embarquée dans l'APK.**
- **Python embarqué optionnel** : la configuration **Chaquopy** est prête (commentée) dans `build.gradle.kts` et `app/build.gradle.kts` si vous souhaitez exécuter `/python-router/router_engine.py` directement sur l'appareil.

## Lancer le projet dans Android Studio
1. Démarrez le backend Kevin IA (`npm run dev` ou `uvicorn main:app --port 8000` dans `python-router/`).
2. Ouvrez le dossier `kotlin-kevin-ia/` dans **Android Studio** (AGP 8.7+, JDK 17).
3. Sur émulateur Android, laissez `http://10.0.2.2:3000`. Sur téléphone physique, utilisez l'URL HTTPS de votre serveur déployé (ou l'IP LAN de votre machine).
4. Lancez **Run `app`** ou générez l'APK via `./gradlew assembleDebug`.
