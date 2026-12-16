import { foldVietnameseForHybrid as fold } from '../knowledge/hybrid-retrieval-ranker';

interface Facet {
  readonly query: RegExp;
  readonly source: RegExp;
}

const priceTopic = /\b(hoc phi|gia|phi|cost|price|pricing|fee|tuition)\b/;
const scopedPrices: readonly Facet[] = [
  { query: /\b(monthly (fee|cost|price)|thue thang|phi thang)\b/, source: /\b(monthly|phi thang|gia thang)\b/ },
  { query: /\b(bao phi cai|phi cai dat|installation (cost|fee|price))\b/, source: /\b(cai dat|installation)\b/ },
  { query: /\b(hardware (cost|fee|price)|gia thiet bi)\b/, source: /\b(thiet bi|hardware)\b/ },
];

const facets: readonly Facet[] = [
  { query: /\b(hoc phi|gia|bao phi|phi|bao nhieu tien|may tien|cost|price|pricing|fee|tuition|how much)\b/, source: priceTopic },
  { query: /\b(hoc bu|makeup class)\b/, source: /\b(hoc bu|makeup class)\b/ },
  { query: /\b(khai giang|kg|start date)\b/, source: /\b(khai giang|start date)\b/ },
  { query: /\b(bao luu|deferral)\b/, source: /\b(bao luu|deferral)\b/ },
  { query: /\b(doi lop)\b/, source: /\b(doi lop)\b/ },
  { query: /\b(hoc thu|trial)\b/, source: /\b(hoc thu|trial)\b/ },
  { query: /\b(si so|may nguoi|class size)\b/, source: /\b(si so|class size)\b/ },
  { query: /\b(mock|mo phong)\b/, source: /\b(mo phong|mock)\b/ },
  { query: /\b(thu may|lop toi|lich hoc|schedule)\b/, source: /\b(lich|schedule)\b/ },
  { query: /\b(dat coc|coc|deposit)\b/, source: /\b(dat coc|deposit)\b/ },
  { query: /\b(truy cap|xem video|access period)\b/, source: /\b(truy cap|access period)\b/ },
  { query: /\b(bao hanh|warranty)\b/, source: /\b(bao hanh|warranty)\b/ },
  { query: /\b(doi tra|cho doi|return policy)\b/, source: /\b(doi tra|return policy)\b/ },
  { query: /\bsla\b/, source: /\bsla\b/ },
  { query: /\b(dao tao|onboarding|training)\b/, source: /\b(dao tao|onboarding|training)\b/ },
  { query: /\b(lich su|history)\b/, source: /\b(lich su|history)\b/ },
  { query: /\b(dinh dang|input|file format)\b/, source: /\b(dau vao|dinh dang|input|format)\b/ },
  { query: /\b(may trang|so trang|page limit)\b/, source: /\b(so trang|page limit)\b/ },
  { query: /\b(refresh|lam moi)\b/, source: /\b(refresh|lam moi)\b/ },
  { query: /\b(kho giay|paper size)\b/, source: /\b(giay in|kho giay|paper)\b/ },
  { query: /\b(retention|giu ban sao)\b/, source: /\b(giu ban sao|retention)\b/ },
  { query: /\b(luong|workflow limit)\b/, source: /\b(gioi han luong|workflow limit)\b/ },
  { query: /\b(ghi am|thu am|call recording)\b/, source: /\b(ghi am|thu am|call recording)\b/ },
  { query: /\b(hoc trong bao lau|thoi luong|duration)\b/, source: /\b(giai doan|thoi luong|duration)\b/ },
];

function words(text: string): string {
  return (fold(text).match(/[a-z0-9]+/g) ?? []).join(' ');
}

/** Recognize an explicit "entity · topic" title; ordinary titles use the existing lexical gate. */
export function matchTitledFacet(rawQuery: string, rawTitle: string): boolean | undefined {
  const separator = rawTitle.lastIndexOf(' · ');
  if (separator < 0) return undefined;
  const entity = words(rawTitle.slice(0, separator));
  const topic = words(rawTitle.slice(separator + 3));
  const query = words(rawQuery);
  if (entity.split(' ').length < 2 || !topic) return undefined;

  const entityPhrase = ` ${entity} `;
  const queryPhrase = ` ${query} `;
  if (!queryPhrase.includes(entityPhrase)) return false;

  const request = queryPhrase.replace(entityPhrase, ' ');
  const scopedPrice = scopedPrices.find(facet => facet.query.test(request));
  if (scopedPrice) return priceTopic.test(topic) && scopedPrice.source.test(topic);
  const explicitFacets = facets.filter(facet => facet.query.test(request));
  if (explicitFacets.length === 0) return undefined;
  return explicitFacets.some(facet => facet.source.test(topic));
}
