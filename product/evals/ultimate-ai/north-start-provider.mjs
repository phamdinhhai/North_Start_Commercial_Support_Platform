/**
 * Promptfoo custom provider calling the compiled North Start CoreBrainService
 * against an isolated SYNTHETIC PG16 database and live OpenRouter (`nvidia/nemotron-3.5-super-vl:free`).
 * Never prints or logs API keys; strictly synthetic data only.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const distRoot = resolve(__dirname, '../../dist');

function loadOpenRouterKey() {
  if (process.env.OPENROUTER_API_KEY?.trim()) return process.env.OPENROUTER_API_KEY.trim();
  if (process.env.OPENROUTER_API?.trim()) return process.env.OPENROUTER_API.trim();
  const envPath = resolve(repoRoot, '.env');
  if (existsSync(envPath)) {
    const raw = readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = /^(?:OPENROUTER_API_KEY|OPENROUTER_API)\s*=\s*(.+)$/.exec(line.trim());
      if (m?.[1]) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

export default class NorthStartCoreBrainProvider {
  id() {
    return 'north-start-core-brain-openrouter';
  }

  async callApi(prompt, context) {
    const apiKey = loadOpenRouterKey();
    if (!apiKey) {
      return { error: 'OPENROUTER_API key not configured in environment or .env' };
    }
    const { executeSingleSyntheticPrompt } = await import('./run-live-openrouter-qualification.mjs');
    const role = context?.vars?.role || 'manager';
    const result = await executeSingleSyntheticPrompt({
      question: prompt,
      role,
      apiKey,
      distRoot,
    });
    return {
      output: JSON.stringify(result),
    };
  }
}
