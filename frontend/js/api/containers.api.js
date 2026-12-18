import { API_BASE, fetchWithAuth } from './fetch.js';

/** Reads an error response: the server's message, and its code (e.g. docker_unavailable). */
async function failure(response, fallback) {
    if (response.status === 401) return new Error('Session expirée');
    const body = await response.json().catch(() => ({}));
    return Object.assign(new Error(body.message || fallback), { code: body.code });
}

export async function getContainers() {
    const response = await fetchWithAuth(`${API_BASE}/api/containers`, { method: 'GET' });
    if (!response.ok) throw await failure(response, 'Impossible de récupérer les conteneurs.');
    return response.json();
}

/** Ports, networks, mounts and variable names of one container, for its panel. */
export async function getContainerDetails(id) {
    const response = await fetchWithAuth(`${API_BASE}/api/containers/${encodeURIComponent(id)}`);
    if (!response.ok) throw await failure(response, 'Le conteneur n’a pas pu être lu.');
    return response.json();
}

/** Runs an action on every container of a Compose project: { results: [{ name, ok, message }] }. */
export async function actionProject(project, action) {
    const response = await fetchWithAuth(
        `${API_BASE}/api/containers/projects/${encodeURIComponent(project)}/${action}`,
        { method: 'POST' },
    );
    if (!response.ok) throw await failure(response, 'L’action sur le projet a échoué.');
    return response.json();
}

export async function actionContainer(id, action) {
    const base = `${API_BASE}/api/containers/${encodeURIComponent(id)}`;
    const response = await fetchWithAuth(action === 'remove' ? base : `${base}/${action}`, {
        method: action === 'remove' ? 'DELETE' : 'POST',
    });
    if (!response.ok) throw await failure(response, `Erreur lors de l'action ${action}`);
    return response.json();
}
