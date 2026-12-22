import fs from 'node:fs';
import path from 'node:path';
/**
 * Retrieves an entry from an LRU-bounded Map and refreshes its recency position.
 */
export function getBoundedMapEntry(map, key) {
    if (!map.has(key))
        return undefined;
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
    return val;
}
/**
 * Inserts/updates a Map entry while evicting the oldest entries once `maxEntries` is reached.
 */
export function setBoundedMapEntry(map, key, value, maxEntries) {
    if (map.has(key)) {
        map.delete(key);
    }
    while (map.size >= Math.max(1, maxEntries)) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === undefined)
            break;
        map.delete(oldestKey);
    }
    map.set(key, value);
}
/**
 * Prunes the oldest cached files in a directory so disk usage remains strictly bounded.
 */
export function pruneOldestFiles(dirPath, maxFiles) {
    try {
        if (!fs.existsSync(dirPath))
            return;
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        const files = [];
        for (const entry of entries) {
            if (!entry.isFile())
                continue;
            const fullPath = path.join(dirPath, entry.name);
            try {
                const st = fs.statSync(fullPath);
                files.push({ fullPath, mtimeMs: st.mtimeMs });
            }
            catch { }
        }
        if (files.length <= maxFiles)
            return;
        files.sort((a, b) => a.mtimeMs - b.mtimeMs);
        const excess = files.length - maxFiles;
        for (let i = 0; i < excess; i++) {
            try {
                fs.unlinkSync(files[i].fullPath);
            }
            catch { }
        }
    }
    catch { }
}
