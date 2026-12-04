# Contribuer à DockFlow

DockFlow doit rester **léger et utile** : chaque dépendance, chaque fichier et chaque
ligne doivent justifier leur présence. En cas de doute, on n'ajoute pas.

## Commandes (backend)

```bash
cd backend
npm run dev      # serveur avec rechargement (node --watch)
npm run lint     # Biome : lint + format, échoue si quelque chose ne va pas
npm run format   # Biome : corrige automatiquement
npm test         # tests (node:test, aucune dépendance)
```

`npm run lint` et `npm test` doivent passer avant chaque commit.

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
└── test/                  tests node:test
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

## Commits

Format [Conventional Commits](https://www.conventionalcommits.org/) :
`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, `test:`, avec un scope si utile
(`fix(auth): ...`). Un commit = une intention.
