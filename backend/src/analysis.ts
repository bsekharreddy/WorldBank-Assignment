import type { Priority } from '../../shared/contract.ts';
const suggestions: { pattern: RegExp; text: string }[] = [
  { pattern: /unemployment|employment|\bjobs?\b|apprentice|skills|workers/i, text: 'Improve employment and skills through targeted, affordable programmes.' },
  { pattern: /transport|\broads?\b|\bmarket[s]?\b|ferry|rail|logistics/i, text: 'Improve reliable transport and access to essential markets and services.' },
  { pattern: /flood|drainage|storm|seawall/i, text: 'Reduce flood disruption through preparedness and targeted maintenance.' },
  { pattern: /drought|irrigation|water|harvest/i, text: 'Improve water security and resilience of local agriculture.' },
  { pattern: /clinic|health|doctor|patient/i, text: 'Improve access to essential healthcare.' },
  { pattern: /tailings|pollution|environment/i, text: 'Reduce environmental risks and strengthen monitoring.' },
  { pattern: /tourism|visitor/i, text: 'Strengthen year-round economic opportunities.' }
];
export function propose(briefing: string): Priority[] {
  const selected = suggestions.filter(item => item.pattern.test(briefing)).slice(0, 5).map(item => item.text);
  if (!selected.length) selected.push('Identify the most urgent service or economic gap.', 'Select an achievable intervention with a measurable outcome.');
  return selected.map((text, i) => ({ id: `priority-${i + 1}`, text }));
}
