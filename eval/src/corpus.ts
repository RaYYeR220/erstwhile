import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export interface Label {
  id: string;
  file: string;
  split: 'calib' | 'test';
  label: 'altered' | 'original';
  technique: string;
  control: string | null;
  docType: string;
  producer: string;
  changes: { page: number; field: string; original: string; forged: string }[];
  totalsConsistent: boolean | null;
}

export const CORPUS_DIR = fileURLToPath(new URL('../../corpus/out/', import.meta.url));
export const RESULTS_DIR = fileURLToPath(new URL('../results/', import.meta.url));

export async function loadLabels(dir = CORPUS_DIR): Promise<Label[]> {
  const text = await readFile(dir + 'labels.jsonl', 'utf8');
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Label);
}

export const variantOf = (l: Label) => l.control ?? l.technique;
