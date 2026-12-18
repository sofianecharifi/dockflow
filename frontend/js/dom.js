// DOM helpers shared by the pages and components.

export function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** Runs a task with its button disabled and relabelled meanwhile. */
export function busy(button, pendingLabel, task) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = pendingLabel;
    return task().finally(() => {
        button.disabled = false;
        button.textContent = label;
    });
}
