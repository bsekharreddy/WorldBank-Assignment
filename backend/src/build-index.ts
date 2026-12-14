import { saveIndex } from './index.ts';
const index = await saveIndex();
console.log(`Indexed ${index.chunks.length} passages; ${index.audit.length} exclusions.`);
for (const entry of index.audit) console.log(`${entry.source}:${entry.line} — ${entry.reason}`);
