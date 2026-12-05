# Contribuer à DockFlow

DockFlow doit rester **léger et utile** : chaque dépendance, chaque fichier et chaque
ligne doivent justifier leur présence. En cas de doute, on n'ajoute pas.

## Commandes

À la racine du dépôt (formateur et linter, pour le backend **et** le frontend) :

```bash
npm install      # installe Biome et active le hook pre-commit
npm run lint     # Biome : lint + format, échoue si quelque chose ne va pas
npm run format   # Biome : corrige automatiquement
```

Dans `backend/` :

```bash
npm run dev      # serveur avec rechargement (node --watch)
npm test         # tests unitaires + intégration (node:test)
```

Le hook `pre-commit` vérifie les fichiers indexés et bloque un commit mal formaté
(`git commit --no-verify` pour passer outre une fois). La CI relance lint et tests
à chaque push.

## Tests

```
backend/test/
├── unit/          une fonction isolée, Docker et l'OS remplacés par des faux
│                  (validation, pull & recreate et son rollback, calcul CPU/RAM)
└── integration/   le vrai serveur (HTTP + WebSocket) sur un port libre,
                   SQLite en mémoire ; docker.test.js parle au vrai Docker
```

- Les tests Docker sont **ignorés** si aucun démon n'est joignable (en local),
  et **obligatoires** en CI (`REQUIRE_DOCKER=1`).
- Un bug corrigé = un test qui l'aurait attrapé.
- Chaque fichier tourne dans son propre processus, avec sa propre base.

## Conventions de code (backend)

### Structure

```
backend/
├── app.js                 point d'entrée : init DB puis listen
├── src/app.js             construit l'app Express (importable par les tests)
├── src/config/            env, base SQLite, client Docker
├── src/lib/               utilitaires transverses (HttpError, validation)
├── src/middlewares/       middlewares Express
├── src/modules/<module>/  <module>.routes.js · .controller.js · .service.js
└── test/                  unit/ et integration/ (voir « Tests »)
```

- **routes** : déclarent les URL et les middlewares, rien d'autre.
- **controller** : lit `req`, valide l'entrée, appelle le service, écrit `res`.
  Pas de `try/catch` : Express 5 transmet les erreurs async au gestionnaire central.
- **service** : logique métier, SQL, Docker. Ne connaît ni `req` ni `res`.
  Signale les erreurs attendues avec `throw new HttpError(status, message)`.

### Style

- Modules = fonctions exportées (`module.exports = { a, b }`), pas de classes singleton.
- `const` par défaut, `let` si réassignation, jamais `var`.
- Imports Node avec le préfixe `node:` (`require('node:crypto')`).
- Nommage : `camelCase` (variables, fonctions), `UPPER_SNAKE_CASE` (constantes de module),
  `kebab-case` pour les fichiers transverses (`http-error.js`).
- better-sqlite3 est synchrone : on ne l'enveloppe pas dans des `async` artificiels.
- Formatage géré par Biome (4 espaces, quotes simples, `;`, largeur 100).

### API

- Les réponses d'erreur ont toujours la forme `{ "message": "..." }`.
- Les messages destinés à l'utilisateur sont **en français**. Le code, les noms,
  les commentaires et les logs serveur sont en anglais.
- Codes HTTP : `400` entrée invalide, `401` non authentifié, `403` interdit,
  `404` introuvable, `409` conflit d'état, `429` trop de requêtes, `500` sinon.
- Ne jamais renvoyer de détail interne (stack, SQL) dans une réponse `500`.

### Commentaires

Un commentaire explique **pourquoi**, jamais **ce que** fait la ligne suivante.
Pas de commentaire qui paraphrase le code, pas de JSDoc sur une fonction évidente,
pas de commentaire « TODO » sans contexte.

### Dépendances

Avant d'ajouter un paquet : la bibliothèque standard de Node le fait-elle ?
Peut-on l'écrire en moins de 30 lignes lisibles ? Si oui, pas de dépendance.

## Versions Android

GitHub Actions construit l'APK (`.github/workflows/android.yml`) :

| Événement | Résultat |
|---|---|
| Push sur une branche qui touche `frontend/` | APK de debug, pour vérifier que l'app compile (artefact du run, 7 jours) |
| Merge sur `main` | APK signé dans la pré-release **nightly**, remplacée à chaque merge |
| Tag `vX.Y.Z` | APK signé dans la release `vX.Y.Z` |

Publier une version stable :

```bash
git tag v1.2.0 && git push origin v1.2.0
```

### Clé de signature (une seule fois)

Android n'installe une mise à jour que si elle est signée avec **la même clé** que la version installée. Il ne faut jamais la régénérer : sauvegardez le fichier `.jks` et ses mots de passe hors du dépôt.

```bash
keytool -genkeypair -v -keystore dockflow-release.jks -alias dockflow -keyalg RSA -keysize 4096 -validity 10000
```

Puis, dans *Settings → Secrets and variables → Actions* du dépôt, ajoutez :

| Secret | Valeur |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | la sortie de `base64 -w0 dockflow-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | le mot de passe du keystore |
| `ANDROID_KEY_ALIAS` | `dockflow` |
| `ANDROID_KEY_PASSWORD` | le mot de passe de la clé |

Sans ces secrets, le workflow ne publie rien et l'indique par un avertissement.

## Commits

Format [Conventional Commits](https://www.conventionalcommits.org/) :
`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, `test:`, avec un scope si utile
(`fix(auth): ...`). Un commit = une intention.
