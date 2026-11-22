/** Frequently used CBS indices, verified against the live catalog. */
export interface FeaturedIndex {
  code: number;
  name: string;
  name_he: string;
  why: string;
}

export const FEATURED_INDICES: FeaturedIndex[] = [
  { code: 120010, name: "Consumer Price Index - General", name_he: "מדד המחירים לצרכן - כללי", why: "Headline CPI; the default for rent, salaries, contracts and index-linked loans" },
  { code: 120030, name: "CPI excluding vegetables, fruit and housing", name_he: "המדד ללא ירקות ופירות וללא דיור", why: "A common core-inflation gauge" },
  { code: 110045, name: "CPI excluding energy", name_he: "המדד ללא אנרגיה", why: "Core inflation without energy prices" },
  { code: 120450, name: "CPI - Housing", name_he: "דיור", why: "Rent and owner-occupied housing services inside the CPI" },
  { code: 110050, name: "CPI - Food, including vegetables and fruit", name_he: "מזון כולל ירקות ופירות", why: "Food prices inside the CPI" },
  { code: 40010, name: "Prices of Dwellings", name_he: "מחירי דירות", why: "Home purchase prices (not part of the CPI); published as rolling two-month averages" },
  { code: 70000, name: "New Dwellings Price Index", name_he: "מדד מחירי דירות חדשות", why: "Prices of newly built dwellings" },
  { code: 200010, name: "Input prices in residential building - general", name_he: "מדד מחירי תשומה בבנייה למגורים - כללי", why: "The construction-inputs index used to link new-apartment purchase contracts" },
  { code: 800010, name: "Input prices in commercial and office building - general", name_he: "מדד מחירי תשומה בבנייה למבני מסחר ומשרדים - כללי", why: "Linkage for commercial construction contracts" },
  { code: 240010, name: "Input prices in road construction and bridging - general", name_he: "מדד מחירי תשומה בסלילה וגישור - כללי", why: "Linkage for infrastructure tenders" },
  { code: 170030, name: "Wholesale price index of manufacturing output", name_he: "מדד מחירי תפוקת התעשייה", why: "Producer prices for the domestic market" },
  { code: 260010, name: "Input prices in agriculture - general", name_he: "מדד מחירי תשומה בענף החקלאות - כללי", why: "Farm input costs" },
];

/** Core-inflation measures reported by get_cpi_summary. */
export const CPI_CORE_CODES = [120030, 110045, 110040, 120020];

/** The CPI's main consumption groups (plus vegetables and fruit). */
export const CPI_GROUP_CODES = [110050, 120040, 120450, 120520, 120660, 120850, 121230, 121050, 121320, 121430];

/** CPI headline, core measures and main groups: everything get_cpi_summary fetches in one request. */
export const CPI_SUMMARY_CODES = [120010, ...CPI_CORE_CODES, ...CPI_GROUP_CODES];

export const CPI_CODE = 120010;
