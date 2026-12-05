// The container panel: everything a person needs about one container, with its actions. A side
// drawer on a desktop, a bottom sheet on a phone (same <dialog>, styled by .drawer).
import { getContainerDetails } from '../../api/containers.api.js';
import { describeRestartPolicy } from '../../containers.js';
import { describeStatus } from '../../format.js';
import { createPorts } from '../row.js';

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(label, className, action, id) {
    const node = element('button', className, label);
    node.type = 'button';
    node.dataset.action = action;
    node.dataset.id = id;
    return node;
}

/** A titled block of facts: [label, value (text or node)] pairs; empty values are skipped. */
function section(title, facts) {
    const rows = facts.filter(([, value]) => value !== null && value !== undefined && value !== '');
    if (!rows.length) return null;
    const block = element('section', 'mb-6 last:mb-0');
    block.append(element('h3', 'mb-2.5 text-[0.8125rem] font-semibold', title));
    const list = element('dl', 'facts');
    for (const [label, value] of rows) {
        const dd = element('dd');
        if (typeof value === 'string') dd.textContent = value;
        else dd.append(value);
        list.append(element('dt', null, label), dd);
    }
    block.append(list);
    return block;
}

function mono(text, className = '') {
    return element('span', `font-mono text-xs ${className}`, text);
}

/** A list (one node per line) inside a facts value. */
function lines(nodes) {
    const wrap = element('div', 'space-y-1');
    wrap.append(...nodes);
    return wrap;
}

function copyButton(text) {
    const copy = element('button', 'btn btn-ghost btn-sm -my-1 ml-1 h-6 px-1.5 text-xs', 'Copier');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text);
            copy.textContent = 'Copié';
        } catch {
            copy.textContent = 'Impossible';
        }
        setTimeout(() => {
            copy.textContent = 'Copier';
        }, 1500);
    });
    return copy;
}

export class ContainerPanel {
    constructor() {
        this.dialog = document.getElementById('container-panel');
        this.body = document.getElementById('panel-body');
        this.actions = document.getElementById('panel-actions');
        this.currentId = null;
        this.summary = null;
        if (!this.dialog) return;

        this.dialog
            .querySelector('[data-close-panel]')
            ?.addEventListener('click', () => this.dialog.close());
        // A click on the backdrop lands on the dialog element itself.
        this.dialog.addEventListener('click', (event) => {
            if (event.target === this.dialog) this.dialog.close();
        });
        this.dialog.addEventListener('close', () => {
            this.markRow(null);
            this.currentId = null;
            if (window.location.hash.startsWith('#container=')) {
                history.replaceState(null, '', window.location.pathname);
            }
        });
    }

    get isOpen() {
        return Boolean(this.dialog?.open);
    }

    markRow(id) {
        for (const row of document.querySelectorAll('.ct-row[aria-current]')) {
            row.removeAttribute('aria-current');
        }
        if (id) {
            document
                .querySelector(`.ct-row[data-container-id="${CSS.escape(id)}"]`)
                ?.setAttribute('aria-current', 'true');
        }
    }

    /** Opens the panel for a container of the list (`summary` from the list or a stats push). */
    async open(summary) {
        if (!this.dialog || !summary) return;
        this.currentId = summary.id;
        this.summary = summary;
        this.renderHeader(summary);
        this.renderActions(summary);
        this.body.replaceChildren(this.loading());
        this.markRow(summary.id);
        if (!this.dialog.open) this.dialog.showModal();
        this.dialog.querySelector('[data-close-panel]')?.focus();

        try {
            const details = await getContainerDetails(summary.id);
            // Another container may have been opened while this one loaded.
            if (this.currentId === summary.id) this.renderDetails(details);
        } catch (error) {
            if (this.currentId !== summary.id) return;
            this.body.replaceChildren(
                element(
                    'p',
                    'text-sm text-muted',
                    error.message || 'Le conteneur n’a pas pu être lu.',
                ),
            );
        }
    }

    /** Keeps the header and actions in step with stats pushes while the panel is open. */
    update(summary) {
        if (!this.isOpen || summary?.id !== this.currentId) return;
        const stateChanged = summary.state !== this.summary?.state;
        this.summary = { ...this.summary, ...summary };
        this.renderHeader(this.summary);
        if (stateChanged) {
            this.renderActions(this.summary);
            // Started or stopped: uptime, exit code and IPs changed with it.
            getContainerDetails(summary.id)
                .then((details) => this.currentId === summary.id && this.renderDetails(details))
                .catch(() => {});
        }
    }

    /** The container left the list (removed): the panel has nothing left to show. */
    removed(id) {
        if (this.currentId === id) this.dialog.close();
    }

    loading() {
        const wrap = element('div', 'space-y-3');
        for (const width of ['w-2/3', 'w-1/2', 'w-3/5', 'w-2/5']) {
            wrap.append(element('span', `skeleton ${width}`));
        }
        return wrap;
    }

    renderHeader(summary) {
        const { text, tone } = describeStatus(summary.state, summary.status);
        document.getElementById('panel-name').textContent = summary.name || 'Sans nom';
        document.getElementById('panel-image').textContent = summary.image;
        const dot = document.getElementById('panel-dot');
        dot.dataset.tone = tone;
        dot.title = text;
    }

    renderActions(summary) {
        const { id } = summary;
        const running = summary.state === 'running';
        const nodes = [
            running
                ? button('Arrêter', 'btn btn-secondary btn-sm', 'stop', id)
                : button('Démarrer', 'btn btn-primary btn-sm', 'start', id),
        ];
        if (running) nodes.push(button('Redémarrer', 'btn btn-secondary btn-sm', 'restart', id));
        nodes.push(button('Logs', 'btn btn-secondary btn-sm', 'logs', id));
        if (running && document.body.dataset.terminal !== 'off') {
            const terminal = button('Terminal', 'btn btn-secondary btn-sm', 'terminal', id);
            terminal.dataset.admin = '';
            nodes.push(terminal);
        }
        const more = button('', 'btn btn-ghost btn-sm btn-icon ml-auto', 'menu', id);
        more.setAttribute('aria-label', 'Plus d’actions');
        more.setAttribute('aria-haspopup', 'menu');
        more.dataset.admin = '';
        more.innerHTML =
            '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="19" cy="12" r="1.75"/></svg>';
        nodes.push(more);
        for (const node of nodes) {
            if (node.dataset.action !== 'logs') node.dataset.admin = '';
        }
        this.actions.replaceChildren(...nodes);
    }

    renderDetails(d) {
        const { text } = describeStatus(this.summary?.state ?? d.state, this.summary?.status ?? '');
        const when = (iso) => {
            const ms = Date.parse(iso);
            return ms > 0 ? dateFormat.format(ms) : null;
        };
        const blocks = [
            section('État', [
                ['État', text],
                [
                    'Santé',
                    d.health &&
                        {
                            healthy: 'Saine',
                            unhealthy: 'En échec',
                            starting: 'Vérification en cours',
                        }[d.health],
                ],
                ['Démarré le', d.state === 'running' ? when(d.startedAt) : null],
                ['Arrêté le', d.state !== 'running' ? when(d.finishedAt) : null],
                ['Code de sortie', d.state !== 'running' && d.exitCode ? String(d.exitCode) : null],
                ['Redémarrages', String(d.restartCount ?? 0)],
                ['Redémarrage auto', describeRestartPolicy(d.restartPolicy)],
                ['Créé le', when(d.createdAt)],
                [
                    'Historique',
                    (() => {
                        const link = element(
                            'a',
                            'text-accent-text hover:underline',
                            'Processeur, mémoire et disque sur 7 jours',
                        );
                        link.href = `resources.html?c=${encodeURIComponent(d.name)}`;
                        return link;
                    })(),
                ],
            ]),
            section('Réseau', [
                ['Ports', d.ports.some((p) => p.public) ? createPorts(d.ports) : null],
                [
                    'Ports internes',
                    d.ports.some((p) => !p.public)
                        ? mono(
                              d.ports
                                  .filter((p) => !p.public)
                                  .map((p) =>
                                      p.type === 'tcp' ? p.private : `${p.private}/${p.type}`,
                                  )
                                  .join(', '),
                          )
                        : null,
                ],
                [
                    d.networks.length > 1 ? 'Réseaux' : 'Réseau',
                    d.networks.length
                        ? lines(
                              d.networks.map((n) => {
                                  const line = element('p', 'flex flex-wrap gap-x-2');
                                  line.append(element('span', null, n.name));
                                  if (n.ip) line.append(mono(n.ip, 'text-faint'));
                                  return line;
                              }),
                          )
                        : null,
                ],
            ]),
            section('Stockage', [
                [
                    'Montages',
                    d.mounts.length
                        ? lines(
                              d.mounts.map((m) => {
                                  const line = element('p');
                                  line.append(mono(m.destination));
                                  const from = m.name ?? m.source;
                                  if (from) {
                                      line.append(
                                          element(
                                              'span',
                                              'block text-xs text-faint',
                                              `${m.type === 'volume' ? 'Volume' : 'Dossier'} ${from}${m.readOnly ? ', lecture seule' : ''}`,
                                          ),
                                      );
                                  }
                                  return line;
                              }),
                          )
                        : 'Aucun : les données disparaissent avec le conteneur.',
                ],
            ]),
            section('Configuration', [
                [
                    'Projet Compose',
                    d.project && (d.service ? `${d.project}, service ${d.service}` : d.project),
                ],
                ['Commande', d.command ? mono(d.command) : null],
                [
                    `Variables (${d.env.length})`,
                    d.env.length
                        ? (() => {
                              const wrap = element('div', 'flex flex-wrap gap-1');
                              for (const name of d.env) wrap.append(element('span', 'port', name));
                              const note = element(
                                  'p',
                                  'mt-1.5 text-xs text-faint',
                                  'Les valeurs ne sont pas affichées : elles contiennent souvent des mots de passe.',
                              );
                              const box = element('div');
                              box.append(wrap, note);
                              return box;
                          })()
                        : null,
                ],
                [
                    'Identifiant',
                    (() => {
                        const line = element('p', 'flex items-center');
                        line.append(mono(d.id.slice(0, 12)), copyButton(d.id));
                        return line;
                    })(),
                ],
            ]),
        ].filter(Boolean);
        this.body.replaceChildren(...blocks);
    }
}
