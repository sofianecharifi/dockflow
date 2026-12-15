// What each journal entry says, as a sentence after the author's name.

const VERBS = {
    'container.start': 'a démarré',
    'container.stop': 'a arrêté',
    'container.restart': 'a redémarré',
    'container.pull': 'a mis à jour l’image de',
    'container.remove': 'a supprimé le conteneur',
    'project.start': 'a démarré le projet',
    'project.stop': 'a arrêté le projet',
    'project.restart': 'a redémarré le projet',
    'project.pull': 'a mis à jour le projet',
    'container.shell': 'a ouvert un terminal dans',
    'image.remove': 'a supprimé l’image',
    'image.prune-dangling': 'a supprimé les images orphelines :',
    'image.prune-unused': 'a supprimé les images inutilisées :',
    'volume.remove': 'a supprimé le volume',
    'volume.backup': 'a sauvegardé le volume',
    'build-cache.prune': 'a vidé le cache de build :',
    'alerts.update': 'a modifié les alertes Discord :',
    'user.create': 'a ajouté l’utilisateur',
    'user.update': 'a modifié l’utilisateur',
    'user.remove': 'a supprimé l’utilisateur',
    'auth.login': 's’est connecté depuis',
    'auth.login-failed': 'a échoué à se connecter depuis',
    'auth.locked': 'a été verrouillé 15 min après 5 échecs, depuis',
};

// Actions that change or remove something for good, shown in red.
const DESTRUCTIVE = new Set([
    'container.remove',
    'image.remove',
    'volume.remove',
    'user.remove',
    'auth.locked',
]);
// Worth a second look, shown in amber.
const WARNINGS = new Set(['container.shell', 'auth.login-failed']);

/** { verb, target, tone } for one journal entry. */
export function activityDescription({ action, target }) {
    return {
        verb: VERBS[action] ?? action,
        target,
        tone: DESTRUCTIVE.has(action) ? 'fail' : WARNINGS.has(action) ? 'warn' : 'idle',
    };
}
