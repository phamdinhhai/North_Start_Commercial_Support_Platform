import { foldVietnameseForHybrid as fold } from '../knowledge/hybrid-retrieval-ranker';
import { removeTitledEntity, splitTitledFacet, stripLeadingEntityClassifier } from './titled-evidence-facet';

export interface CommercialEvidenceSource {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly effectiveUntil?: string | null;
  readonly title: string;
  readonly snippet: string;
}

export interface CommercialEvidenceFact {
  readonly entity: string;
  readonly attribute: 'offering_duration';
  readonly value: number;
  readonly unit: 'day' | 'calendar_month' | 'session';
  readonly scope: 'whole_offering';
  readonly authority: 'approved_knowledge';
  readonly source: Pick<CommercialEvidenceSource, 'documentId' | 'revisionNumber' | 'effectiveUntil'>;
  readonly sentence: string;
}

const durationQuestion = /^(?:(?:how long does (?:it )?last|how long is|duration|(?:hoc trong|keo dai|dien ra trong) bao lau|(?:thoi luong|do dai) (?:la )?bao (?:lau|nhieu)|(?:keo dai )?bao nhieu (?:ngay|tuan|thang|buoi))(?: (?:a|nhi|vay|please))?)$/;
const durationValue = '(\\d{1,4})\\s+(ngay|tuan|thang|buoi|days?|weeks?|months?|sessions?)';

function words(text: string): string {
  return (fold(text).match(/[a-z0-9]+/g) ?? []).join(' ');
}

export function asksOfferingDuration(query: string, title: string): boolean {
  const withoutEntity = words(removeTitledEntity(query, title));
  if (withoutEntity === words(query)) return false;
  return durationQuestion.test(withoutEntity.replace(/\b(?:khoa hoc|khoa|lop|goi|san pham|chuong trinh|course|program|plan|offering|the)\b/g, '').trim().replace(/\s+/g, ' '));
}

/** Extract an exact whole-offering claim from an already authorized, approved source. */
export function readOfferingDurations(source: CommercialEvidenceSource): readonly CommercialEvidenceFact[] {
  const title = splitTitledFacet(source.title);
  if (!title || /\b(?:internal|note|ghi chu|noi bo)\b/.test(title.topic)) return [];
  const entity = stripLeadingEntityClassifier(title.entity);
  if (entity.split(' ').length < 2) return [];
  const name = entity.replace(/ /g, '\\s+');
  const classifier = '(?:(?:khoa(?: hoc)?|lop|chuong trinh|goi|the|course|program|plan)\\s+)*';
  const assertion = new RegExp(
    `^(?:(?:thoi luong|duration of)\\s+${classifier}${name}\\s+(?:la|is)\\s+|${classifier}${name}\\s+(?:keo dai|lasts)\\s+)${durationValue}$`,
  );
  const facts = new Map<string, CommercialEvidenceFact>();
  for (const clause of source.snippet.split(/(?<=[.!?。！？])\s+|\r?\n+/)) {
    if (/(?:\.{3}|…)\s*$/.test(clause)) continue;
    const match = words(clause).match(assertion);
    if (!match) continue;
    let value = Number(match[1]);
    if (!value) continue;
    const rawUnit = match[2];
    const unit = /^(?:thang|month)/.test(rawUnit) ? 'calendar_month' : /^(?:buoi|session)/.test(rawUnit) ? 'session' : 'day';
    if (/^(?:tuan|week)/.test(rawUnit)) value *= 7;
    facts.set(`${value}:${unit}`, {
      entity, attribute: 'offering_duration', value, unit, scope: 'whole_offering',
      authority: 'approved_knowledge',
      source: { documentId: source.documentId, revisionNumber: source.revisionNumber, effectiveUntil: source.effectiveUntil },
      sentence: clause.trim(),
    });
  }
  return [...facts.values()];
}

export function hasConflictingCommercialFacts(facts: readonly CommercialEvidenceFact[]): boolean {
  const seen = new Map<string, number>();
  for (const fact of facts) {
    const key = JSON.stringify([fact.entity, fact.attribute, fact.scope, fact.authority, fact.unit]);
    const current = seen.get(key);
    if (current !== undefined && current !== fact.value) return true;
    seen.set(key, fact.value);
  }
  return false;
}
