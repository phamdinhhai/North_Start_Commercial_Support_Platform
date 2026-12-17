import { foldVietnameseForHybrid as fold } from '../knowledge/hybrid-retrieval-ranker';

interface Facet {
  readonly query: RegExp;
  readonly source: RegExp;
  readonly bodySource?: RegExp;
  readonly isPrice?: boolean;
}

interface ScopedPriceFacet extends Facet {
  readonly bodySource: RegExp;
}

const priceTopic = /\b(hoc phi|gia|gia ban|bang gia|tien cuoc|muc cuoc|(?<!mien |hoan )phi|le phi|chi phi|phi khoi tao|cost|price|pricing|fee|one time fee|tuition)\b/;
const priceBody = /\b(hoc phi|gia|gia ban|bang gia|tien cuoc|muc cuoc|(?<!hoan )phi|mien phi|free|le phi|chi phi|phi khoi tao|cost|price|pricing|fee|one time fee|tuition|vnd|dong|trieu|usd|eur)\b/;

const scopedPrices: readonly ScopedPriceFacet[] = [
  {
    query: /\b(monthly (fee|cost|price)|thue thang|phi thang|phi theo thang|dong theo thang)\b/,
    source: /\b(monthly|phi thang|gia thang|thue thang)\b/,
    bodySource: /\b(monthly|per month|phi thang|gia thang|thue thang|hang thang|moi thang)\b|\/\s*(?:thang|month)\b/,
  },
  {
    query: /\b(bao phi cai|phi cai dat|phi khoi tao|one time fee|installation (cost|fee|price))\b/,
    source: /\b(cai dat|khoi tao|one time|installation)\b/,
    bodySource: /\b(cai dat|khoi tao|trien khai|one[- ]time|installation|setup fee)\b/,
  },
  {
    query: /\b(hardware (cost|fee|price)|gia thiet bi)\b/,
    source: /\b(thiet bi|hardware)\b/,
    bodySource: /\b(thiet bi|hardware)\b/,
  },
];

const facets: readonly Facet[] = [
  { query: /\b((?<!hoan )hoc phi|gia|gia ban|bao phi|tien cuoc|muc cuoc|tinh tien|may trieu|dong nguyen khoa|moi thang mat bao nhieu|(?<!mien |hoan |hoan hoc )phi|bao nhieu tien|may tien|cost|price|pricing|fee|one time fee|tuition|how much)\b/, source: priceTopic, bodySource: priceBody, isPrice: true },
  { query: /\b(hoc bu|makeup class)\b/, source: /\b(hoc bu|makeup class)\b/, bodySource: /\b(hoc bu|makeup class|buoi bu)\b/ },
  { query: /\b(doi lich|doi buoi hoc|chuyen buoi hoc|reschedule)\b/, source: /\b(doi lich|doi buoi hoc|chuyen buoi hoc|reschedule)\b/, bodySource: /\b(doi lich|doi buoi hoc|chuyen buoi hoc|reschedule|chuyen lich)\b/ },
  { query: /\b(khai giang|kg|start date)\b/, source: /\b(khai giang|start date)\b/, bodySource: /\b(khai giang|start date|mo lop)\b/ },
  { query: /\b(han (?:chot )?(?:dang ky|ghi danh|nop ho so)|(?:registration|enrollment|application) deadline)\b/, source: /\b(han (?:chot )?(?:dang ky|ghi danh|nop ho so)|(?:registration|enrollment|application) deadline)\b/ },
  { query: /\b(bao luu|deferral)\b/, source: /\b(bao luu|deferral)\b/ },
  { query: /\b(doi lop|chuyen lop)\b/, source: /\b(doi lop|chuyen lop)\b/ },
  { query: /\b(hoc thu|dung thu|trial)\b/, source: /\b(hoc thu|dung thu|trial)\b/ },
  { query: /\b(si so|may nguoi|class size)\b/, source: /\b(si so|class size)\b/, bodySource: /\b(si so|class size|hoc vien|quy mo)\b/ },
  { query: /\b(mock|mo phong)\b/, source: /\b(mo phong|mock)\b/, bodySource: /\b(mo phong|mock|thi thu)\b/ },
  { query: /\b(thu may|lop toi|lich hoc|khung gio|may gio|schedule)\b/, source: /\b(lich|schedule)\b/, bodySource: /\b(lich|schedule|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat|buoi toi|ca toi|khung gio)\b/ },
  { query: /\b(dat coc|coc|deposit)\b/, source: /\b(dat coc|deposit)\b/, bodySource: /\b(dat coc|coc|deposit)\b/ },
  { query: /\b(thanh toan|chuyen khoan|tra gop|the tin dung|payment method|payment)\b/, source: /\b(thanh toan|chuyen khoan|tra gop|payment|hoc phi|gia|phi)\b/, bodySource: /\b(thanh toan|chuyen khoan|tra gop|the tin dung|payment|hoc phi|gia|phi|dong phi|dot)\b/ },
  { query: /\b(truy cap|xem video|access period)\b/, source: /\b(truy cap|access period)\b/, bodySource: /\b(truy cap|xem video|video|ghi hinh|access)\b/ },
  { query: /\b(bao hanh|warranty)\b/, source: /\b(bao hanh|warranty)\b/ },
  { query: /\b(doi tra|cho doi(?!\s+(?:ngu|nhom|lau))|return policy)\b/, source: /\b(doi tra|return policy)\b/, bodySource: /\b(doi tra|cho doi(?!\s+(?:ngu|nhom|lau))|return)\b/ },
  { query: /\bsla\b/, source: /\bsla\b/ },
  { query: /\b(dao tao|onboarding|training)\b/, source: /\b(dao tao|onboarding|training)\b/ },
  { query: /\b(lich su|history)\b/, source: /\b(lich su|history)\b/ },
  { query: /\b(dinh dang|input|file format)\b/, source: /\b((?<!kiem tra )dau vao|dinh dang|input|format)\b/ },
  { query: /\b(may trang|so trang|page limit)\b/, source: /\b(so trang|page limit)\b/, bodySource: /\b(so trang|trang|page)\b/ },
  { query: /\b(refresh|lam moi)\b/, source: /\b(refresh|lam moi)\b/ },
  { query: /\b(kho giay|giay in|paper size)\b/, source: /\b(giay in|kho giay|paper)\b/ },
  { query: /\b(retention|giu ban sao)\b/, source: /\b(giu ban sao|retention)\b/, bodySource: /\b(giu ban sao|retention|sao luu|backup)\b/ },
  { query: /\b(gioi han luong|workflow limit)\b/, source: /\b(gioi han luong|workflow limit)\b/, bodySource: /\b(gioi han luong|workflow|luong)\b/ },
  { query: /\b(ghi am|thu am|call recording)\b/, source: /\b(ghi am|thu am|call recording)\b/ },
  { query: /\b(hoc trong bao lau|thoi luong|duration)\b/, source: /\b(giai doan|thoi luong|duration)\b/, bodySource: /\b(giai doan|thoi luong|duration|tuan|thang|buoi|lo trinh)\b/ },
  { query: /\b(hoan tien|hoan hoc phi|hoan phi|refund)\b/, source: /\b(hoan tien|hoan hoc phi|hoan phi|refund)\b/, bodySource: /\b(hoan tien|hoan hoc phi|hoan phi|hoan tra|hoan lai|duoc hoan|hoan \d+|refund)\b/ },
  { query: /\b((?<!may in )hoa don|vat|invoice)\b/, source: /\b(hoa don|vat|invoice)\b/ },
  { query: /\b(chiet khau|dai ly|nha phan phoi|reseller|distributor)\b/, source: /\b(chiet khau|dai ly|nha phan phoi|phan phoi|reseller|distributor)\b/ },
  { query: /\b(ky tuc xa|ktx|noi tru|cho o|dormitory|housing)\b/, source: /\b(ky tuc xa|ktx|noi tru|cho o|dormitory|housing)\b/ },
  { query: /\b(hoc bong|scholarship)\b/, source: /\b(hoc bong|scholarship)\b/ },
  { query: /\b(dia diem|co so|o dau|hoc o dau|location|campus|venue|address)\b/, source: /\b(dia diem|co so|location|campus|venue|address)\b/, bodySource: /\b(dia diem|co so|chi nhanh|phong|tang|quan|duong|location|campus|venue|room|floor|branch|street|district|online)\b/ },
  { query: /\b(chung chi|bang cap|certificate|certification|diploma)\b/, source: /\b(chung chi|bang cap|certificate|certification|diploma)\b/, bodySource: /\b(chung chi|bang cap|cap chung chi|certificate|certification|diploma|credential)\b/ },
  { query: /\b(thoi gian giao hang|giao hang|van chuyen|delivery time|lead time|shipping|delivery)\b/, source: /\b(giao hang|van chuyen|delivery|lead time|shipping)\b/, bodySource: /\b(giao hang|van chuyen|ban giao|delivery|lead time|shipping|business days?|ngay lam viec)\b/ },
  { query: /\b(khu vuc phuc vu|pham vi phuc vu|vung phuc vu|service area|coverage area|service region)\b/, source: /\b(khu vuc|pham vi|service area|coverage|region)\b/, bodySource: /\b(khu vuc|pham vi|tinh|thanh pho|toan quoc|service area|coverage|region|nationwide|cities)\b/ },
  { query: /\b(thong bao huy|bao huy|huy dich vu|huy goi|cancellation notice|cancellation|cancel)\b/, source: /\b(huy|cancellation|cancel)\b/, bodySource: /\b(huy|bao truoc|thong bao huy|cancellation|cancel|notice|days? prior)\b/ },
  { query: /\b(yeu cau dau vao|dieu kien dau vao|trinh do dau vao|entry requirement|prerequisite|eligibility)\b/, source: /\b(dau vao|entry requirement|prerequisite|eligibility)\b/, bodySource: /\b(dau vao|yeu cau|trinh do|toi thieu|entry requirement|prerequisite|minimum|band|score|level)\b/ },
  { query: /\b(gio ho tro|thoi gian ho tro|khung gio ho tro|support hours|working hours|office hours)\b/, source: /\b(gio ho tro|thoi gian ho tro|support hours|working hours|ho tro)\b/, bodySource: /\b(gio ho tro|ho tro|support hours|support|working hours|24\/7|\d{1,2}[:h]\d{2})\b/ },
  { query: /\b(thoi han doi tra|han doi tra|return window|return period)\b/, source: /\b(doi tra|return)\b/, bodySource: /\b(doi tra|return|ngay|days?)\b/ },
];

const NON_POLICY_NOTE_TOPIC = /\b(ghi chu|note|internal note|noi bo)\b/;
const TITLE_SEPARATOR_RE = /\s+(?:·|—|–|-|\||\?)\s+|:\s+/g;
const LEADING_ENTITY_CLASSIFIER_RE = /^(?:chuong trinh|san pham|dich vu|khoa|lop|goi|trai)\s+/;

function words(text: string): string {
  return (fold(text).match(/[a-z0-9]+/g) ?? []).join(' ');
}

export function stripLeadingEntityClassifier(entity: string): string {
  const stripped = entity.replace(LEADING_ENTITY_CLASSIFIER_RE, '').trim();
  return stripped.split(' ').length >= 2 ? stripped : entity;
}

export function removeTitledEntity(text: string, title: string): string {
  const split = splitTitledFacet(title);
  if (!split) return text;
  const padded = ` ${words(text)} `;
  const entity = ` ${split.entity} `;
  const core = ` ${stripLeadingEntityClassifier(split.entity)} `;
  if (padded.includes(entity)) return padded.replaceAll(entity, ' ').trim();
  if (padded.includes(core)) return padded.replaceAll(core, ' ').trim();
  return text;
}

function stripTopicVersionSuffix(topic: string): string {
  return topic.replace(/\b(?:phien ban|ban|version|v)\s+[a-z0-9]+\b$/i, '').trim();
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

function activeExplicitFacets(request: string): readonly Facet[] {
  return facets.filter(facet => facet.query.test(request));
}

/** Recognize an explicit "entity <sep> topic" title (·, —, –, -, |, ?, :) and enforce exact entity + topic facet match. */
export function matchTitledFacet(rawQuery: string, rawTitle: string, rawSnippet?: string): boolean | undefined {
  const split = splitTitledFacet(rawTitle);
  if (!split) return undefined;
  const { entity, topic } = split;
  const query = words(rawQuery).replace(/\b(?:lop|goi) (tieu chuan|co ban|vip)\b/g, '$1');
  if (entity.split(' ').length < 2 || !topic) return undefined;

  const coreEntity = stripLeadingEntityClassifier(entity);
  const entityPhrase = ` ${entity} `;
  const coreEntityPhrase = ` ${coreEntity} `;
  const queryPhrase = ` ${query} `;
  const matchedEntityPhrase = queryPhrase.includes(entityPhrase)
    ? entityPhrase
    : queryPhrase.includes(coreEntityPhrase)
      ? coreEntityPhrase
      : null;
  if (!matchedEntityPhrase) return false;

  if (NON_POLICY_NOTE_TOPIC.test(topic)) return false;

  const request = queryPhrase.replace(matchedEntityPhrase, ' ');
  const explicitFacets = activeExplicitFacets(request);
  const nonPriceFacets = explicitFacets.filter(facet => !facet.isPrice);
  const scopedPrice = scopedPrices.find(facet => facet.query.test(request));
  if (scopedPrice) {
    if (priceTopic.test(topic)) {
      if (scopedPrice.source.test(topic)) return true;
      if (scopedPrices.some(other => other !== scopedPrice && other.source.test(topic))) return false;
      return rawSnippet !== undefined ? scopedPrice.bodySource.test(fold(`${rawTitle} ${rawSnippet}`)) : false;
    }
    if (nonPriceFacets.some(facet => facet.source.test(topic))) return true;
    return facets.some(facet => facet.source.test(topic)) ? false : undefined;
  }

  const cleanTopic = stripTopicVersionSuffix(topic);
  if (cleanTopic.split(' ').length >= 2 && request.includes(` ${cleanTopic} `)) return true;

  if (explicitFacets.length === 0) return undefined;
  if (explicitFacets.some(facet => facet.source.test(topic))) return true;
  // Reject only when the title explicitly scopes itself to a different known facet;
  // umbrella/general titles (e.g. "Thông tin chính thức", "Chính sách chia đợt") fall through to body grounding.
  const topicDeclaresOtherFacet = facets.some(facet => facet.source.test(topic));
  return topicDeclaresOtherFacet ? false : undefined;
}

/** Rejects candidates whose title AND snippet fail to mention any explicitly queried commercial facet. */
export function hasUnsupportedExplicitFacet(rawQuery: string, rawTitle: string, rawSnippet: string): boolean {
  const split = splitTitledFacet(rawTitle);
  let request = ` ${words(rawQuery)} `;
  if (split) {
    const coreEntity = stripLeadingEntityClassifier(split.entity);
    if (request.includes(` ${split.entity} `)) request = request.replace(` ${split.entity} `, ' ');
    else if (request.includes(` ${coreEntity} `)) request = request.replace(` ${coreEntity} `, ' ');
  }
  const docFolded = fold(`${rawTitle} ${rawSnippet}`);
  const explicitFacets = activeExplicitFacets(request);
  const docWords = ` ${words(`${rawTitle} ${rawSnippet}`)} `;
  const scopedPrice = scopedPrices.find(facet => facet.query.test(request));
  if (scopedPrice && !scopedPrice.bodySource.test(docFolded)) {
    const nonPriceFacets = explicitFacets.filter(facet => !facet.isPrice);
    if (!nonPriceFacets.some(facet => (facet.bodySource ?? facet.source).test(docWords))) return true;
  }

  if (explicitFacets.length === 0) return false;
  return !explicitFacets.some(facet => (facet.bodySource ?? facet.source).test(docWords));
}
