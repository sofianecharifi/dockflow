// What each journal entry says, as a sentence after the author's name.

const VERBS = {
    'container.start': 'a démarré',
    'container.stop': 'a arrêté',
    'container.restart': 'a redémarré',
    'container.pull': 'a mis à jour l’image de',
    'container.remove': 'a supprimé le conteneur',
    'container.shell': 'a ouvert un terminal dans',
    'image.remove': 'a supprimé l’image',
    'image.prune-dangling': 'a supprimé les images orphelines :',
    'image.prune-unused': 'a supprimé les images inutilisées :',
    'volume.remove': 'a supprimé le volume',
    'build-cache.prune': 'a vidé le cache de build :',
    'user.create': 'a ajouté l’utilisateur',
    'user.update': 'a modifié l’utilisateur',
    'user.remove': 'a supprimé l’utilisateur',
};

// Actions that change or remove something for good, shown in red.
const DESTRUCTIVE = new Set(['container.remove', 'image.remove', 'volume.remove', 'user.remove']);

/** { verb, target, tone } for one journal entry. */
export function activityDescription({ action, target }) {
    return {
        verb: VERBS[action] ?? action,
        target,
        tone: DESTRUCTIVE.has(action) ? 'fail' : action === 'container.shell' ? 'warn' : 'idle',
    };
}
