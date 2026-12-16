import { foldVietnameseForHybrid as fold } from '../knowledge/hybrid-retrieval-ranker';

interface Facet {
  readonly query: RegExp;
  readonly source: RegExp;
}

const priceTopic = /\b(hoc phi|gia|gia ban|phi|phi khoi tao|cost|price|pricing|fee|one time fee|tuition)\b/;
const scopedPrices: readonly Facet[] = [
  { query: /\b(monthly (fee|cost|price)|thue thang|phi thang)\b/, source: /\b(monthly|phi thang|gia thang|thue thang)\b/ },
  { query: /\b(bao phi cai|phi cai dat|phi khoi tao|one time fee|installation (cost|fee|price))\b/, source: /\b(cai dat|khoi tao|one time|installation)\b/ },
  { query: /\b(hardware (cost|fee|price)|gia thiet bi)\b/, source: /\b(thiet bi|hardware)\b/ },
];

const facets: readonly Facet[] = [
  { query: /\b(hoc phi|gia|gia ban|bao phi|phi|bao nhieu tien|may tien|cost|price|pricing|fee|one time fee|tuition|how much)\b/, source: priceTopic },
  { query: /\b(hoc bu|makeup class)\b/, source: /\b(hoc bu|makeup class)\b/ },
  { query: /\b(doi lich|reschedule)\b/, source: /\b(doi lich|reschedule)\b/ },
  { query: /\b(khai giang|kg|start date)\b/, source: /\b(khai giang|start date)\b/ },
  { query: /\b(bao luu|deferral)\b/, source: /\b(bao luu|deferral)\b/ },
  { query: /\b(doi lop)\b/, source: /\b(doi lop)\b/ },
  { query: /\b(hoc thu|trial)\b/, source: /\b(hoc thu|trial)\b/ },
  { query: /\b(si so|may nguoi|class size)\b/, source: /\b(si so|class size)\b/ },
  { query: /\b(mock|mo phong)\b/, source: /\b(mo phong|mock)\b/ },
  { query: /\b(thu may|lop toi|lich hoc|schedule)\b/, source: /\b(lich|schedule)\b/ },
  { query: /\b(dat coc|coc|deposit)\b/, source: /\b(dat coc|deposit)\b/ },
  { query: /\b(thanh toan|chuyen khoan|tra gop|the tin dung|payment method|payment)\b/, source: /\b(thanh toan|chuyen khoan|tra gop|payment|hoc phi|gia|phi)\b/ },
  { query: /\b(truy cap|xem video|access period)\b/, source: /\b(truy cap|access period)\b/ },
  { query: /\b(bao hanh|warranty)\b/, source: /\b(bao hanh|warranty)\b/ },
  { query: /\b(doi tra|cho doi|return policy)\b/, source: /\b(doi tra|return policy)\b/ },
  { query: /\bsla\b/, source: /\bsla\b/ },
  { query: /\b(dao tao|onboarding|training)\b/, source: /\b(dao tao|onboarding|training)\b/ },
  { query: /\b(lich su|history)\b/, source: /\b(lich su|history)\b/ },
  { query: /\b(dinh dang|input|file format)\b/, source: /\b(dau vao|dinh dang|input|format)\b/ },
  { query: /\b(may trang|so trang|page limit)\b/, source: /\b(so trang|page limit)\b/ },
  { query: /\b(refresh|lam moi)\b/, source: /\b(refresh|lam moi)\b/ },
  { query: /\b(kho giay|giay in|paper size)\b/, source: /\b(giay in|kho giay|paper)\b/ },
  { query: /\b(retention|giu ban sao)\b/, source: /\b(giu ban sao|retention)\b/ },
  { query: /\b(gioi han luong|workflow limit)\b/, source: /\b(gioi han luong|workflow limit)\b/ },
  { query: /\b(ghi am|thu am|call recording)\b/, source: /\b(ghi am|thu am|call recording)\b/ },
  { query: /\b(hoc trong bao lau|thoi luong|duration)\b/, source: /\b(giai doan|thoi luong|duration)\b/ },
  { query: /\b(hoan tien|hoan hoc phi|hoan phi|refund)\b/, source: /\b(hoan tien|hoan hoc phi|hoan phi|refund)\b/ },
  { query: /\b(chiet khau|dai ly|nha phan phoi|reseller|distributor)\b/, source: /\b(chiet khau|dai ly|nha phan phoi|reseller|distributor)\b/ },
  { query: /\b(ky tuc xa|ktx|noi tru|cho o|dormitory|housing)\b/, source: /\b(ky tuc xa|ktx|noi tru|cho o|dormitory|housing)\b/ },
  { query: /\b(hoc bong|scholarship)\b/, source: /\b(hoc bong|scholarship)\b/ },
];

const NON_POLICY_NOTE_TOPIC = /\b(ghi chu|note|internal note|noi bo)\b/;
const TITLE_SEPARATOR_RE = /\s+(?:·|—|–|-|\||\?)\s+|:\s+/g;

function words(text: string): string {
  return (fold(text).match(/[a-z0-9]+/g) ?? []).join(' ');
}

export function splitTitledFacet(rawTitle: string): { readonly entity: string; readonly topic: string } | null {
  let lastIndex = -1;
  let lastLen = 0;
  for (const match of rawTitle.matchAll(TITLE_SEPARATOR_RE)) {
    if (match.index !== undefined) {
      lastIndex = match.index;
      lastLen = match[0].length;
    }
  }
  if (lastIndex < 0) return null;
  const entity = words(rawTitle.slice(0, lastIndex));
  const topic = words(rawTitle.slice(lastIndex + lastLen));
  if (!entity || !topic) return null;
  return { entity, topic };
}

/** Recognize an explicit "entity <sep> topic" title (·, —, –, -, |, ?, :) and enforce exact entity + topic facet match. */
export function matchTitledFacet(rawQuery: string, rawTitle: string): boolean | undefined {
  const split = splitTitledFacet(rawTitle);
  if (!split) return undefined;
  const { entity, topic } = split;
  const query = words(rawQuery);
  if (entity.split(' ').length < 2 || !topic) return undefined;

  const entityPhrase = ` ${entity} `;
  const queryPhrase = ` ${query} `;
  if (!queryPhrase.includes(entityPhrase)) return false;

  if (NON_POLICY_NOTE_TOPIC.test(topic)) return false;

  const request = queryPhrase.replace(entityPhrase, ' ');
  const scopedPrice = scopedPrices.find(facet => facet.query.test(request));
  if (scopedPrice) return priceTopic.test(topic) && scopedPrice.source.test(topic);
  const explicitFacets = facets.filter(facet => facet.query.test(request));
  if (explicitFacets.length === 0) return undefined;
  if (explicitFacets.some(facet => facet.source.test(topic))) return true;
  // Reject only when the title explicitly scopes itself to a different known facet;
  // umbrella/general titles (e.g. "Thông tin chính thức", "Chính sách chia đợt") fall through to body grounding.
  const topicDeclaresOtherFacet = facets.some(facet => facet.source.test(topic));
  return topicDeclaresOtherFacet ? false : undefined;
}
