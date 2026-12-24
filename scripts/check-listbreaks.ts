// Dev check: numbered lists that continue under a new heading line stay lists (listBreaks in Rich.tsx).
// Usage: npx tsx scripts/check-listbreaks.ts
import { readFileSync } from 'node:fs';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
const src = readFileSync('src/renderer/src/Rich.tsx', 'utf8');
const body = src.slice(src.indexOf('const ITEM_N'), src.indexOf('/** One markdown parse'));
const listBreaks = new Function(`${body.replace('export function', 'function').replace(/: string/g, '').replace(/\]!/g, ']')}; return listBreaks;`)() as (s: string) => string;
const text = 'Store assignments\n\n1. Blank the DM.\n2. Put stores under Tampa East.\n\n**Store details**\n4. Set the day off.\n5. Set lifts to 4.\n\n```\nnote\n4. not a list\n```\nThe year\n2019. was fine';
const tree = unified().use(remarkParse).use(remarkGfm).parse(listBreaks(text)) as { children: { type: string; start?: number }[] };
const lists = tree.children.filter((c) => c.type === 'list').map((c) => c.start);
console.log('lists start at', lists);
if (lists.join() !== '1,4') throw new Error('unexpected lists');
console.log('ok');
