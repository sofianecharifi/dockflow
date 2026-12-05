// Ranking of the command palette. No DOM, so it is unit-tested.

/** Lowercase without accents, so "arrete" finds "Arrêté". */
export function fold(text) {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

/**
 * Items matching `query`, best first: names starting with it, then names containing it, then
 * items whose other text (image, project) contains it. An empty query keeps every item.
 */
export function rankItems(items, query) {
    const q = fold(query.trim());
    if (!q) return items;
    const scored = [];
    for (const item of items) {
        const label = fold(item.label);
        const rest = fold(item.search ?? '');
        const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : rest.includes(q) ? 2 : -1;
        if (score >= 0) scored.push({ item, score });
    }
    return scored.sort((a, b) => a.score - b.score).map(({ item }) => item);
}
