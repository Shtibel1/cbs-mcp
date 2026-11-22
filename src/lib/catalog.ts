/**
 * The CBS index catalog (chapters -> subjects -> index codes), merged from the
 * English and Hebrew trees, plus a bilingual search over it.
 */

export interface RawCode {
  codeId: number;
  codeName: string | null;
  codeNote?: string | null;
  codeLevel?: number | null;
  codeType?: number | null;
  codeFromDate?: string | null;
  codeToDate?: string | null;
  isMonth?: boolean | null;
}

export interface RawSubject {
  subjectId: number;
  subjectName: string | null;
  code: RawCode[] | null;
}

export interface RawChapter {
  chapterId: string;
  chapterName: string | null;
  chapterOrder: number | null;
  mainCode: number | null;
  subject: RawSubject[] | null;
}

export interface RawTree {
  chapters: RawChapter[] | null;
}

export interface CatalogIndex {
  code: number;
  name: string;
  name_he: string;
  chapter_id: string;
  chapter: string;
  chapter_he: string;
  subject_id: number;
  subject: string;
  subject_he: string;
  frequency: "monthly" | "quarterly";
  /** First month with data (YYYY-MM), when CBS publishes it. */
  available_from: string | null;
  /** False for discontinued series, which CBS lists without a date range. */
  active: boolean;
  /** 1 = headline, higher = more detailed breakdown. */
  level: number | null;
  note?: string;
}

export interface CatalogSubject {
  id: number;
  name: string;
  name_he: string;
  index_count: number;
}

export interface CatalogChapter {
  id: string;
  name: string;
  name_he: string;
  main_code: number | null;
  subjects: CatalogSubject[];
}

export interface Catalog {
  chapters: CatalogChapter[];
  /** Unique by code (an index listed under several subjects keeps its first placement). */
  indices: CatalogIndex[];
  byCode: Map<number, CatalogIndex>;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Merge the English and Hebrew catalog trees (same structure, different labels). */
export function buildCatalog(en: RawTree, he: RawTree): Catalog {
  const heChapters = new Map<string, RawChapter>();
  const heSubjects = new Map<number, RawSubject>();
  const heCodes = new Map<number, RawCode>();
  for (const ch of he.chapters ?? []) {
    if (!heChapters.has(`${ch.chapterId}|${ch.chapterOrder}`)) heChapters.set(`${ch.chapterId}|${ch.chapterOrder}`, ch);
    for (const s of ch.subject ?? []) {
      if (!heSubjects.has(s.subjectId)) heSubjects.set(s.subjectId, s);
      for (const c of s.code ?? []) if (!heCodes.has(c.codeId)) heCodes.set(c.codeId, c);
    }
  }

  const chapters: CatalogChapter[] = [];
  const chapterById = new Map<string, CatalogChapter>();
  const indices: CatalogIndex[] = [];
  const byCode = new Map<number, CatalogIndex>();

  for (const ch of en.chapters ?? []) {
    const heCh = heChapters.get(`${ch.chapterId}|${ch.chapterOrder}`);
    // CBS lists a few chapters twice (old and new names); fold them together.
    let chapter = chapterById.get(ch.chapterId);
    if (!chapter) {
      chapter = { id: ch.chapterId, name: clean(ch.chapterName), name_he: clean(heCh?.chapterName), main_code: ch.mainCode, subjects: [] };
      chapterById.set(ch.chapterId, chapter);
      chapters.push(chapter);
    }
    for (const s of ch.subject ?? []) {
      const heS = heSubjects.get(s.subjectId);
      const codes = s.code ?? [];
      if (!chapter.subjects.some((x) => x.id === s.subjectId)) {
        chapter.subjects.push({ id: s.subjectId, name: clean(s.subjectName), name_he: clean(heS?.subjectName), index_count: codes.length });
      }
      for (const c of codes) {
        if (byCode.has(c.codeId)) continue;
        const heC = heCodes.get(c.codeId);
        const entry: CatalogIndex = {
          code: c.codeId,
          name: clean(c.codeName),
          name_he: clean(heC?.codeName),
          chapter_id: chapter.id,
          chapter: chapter.name,
          chapter_he: chapter.name_he,
          subject_id: s.subjectId,
          subject: clean(s.subjectName),
          subject_he: clean(heS?.subjectName),
          frequency: c.isMonth === false ? "quarterly" : "monthly",
          available_from: c.codeFromDate ? c.codeFromDate.slice(0, 7) : null,
          active: Boolean(c.codeFromDate),
          level: c.codeLevel ?? null,
        };
        const note = clean(c.codeNote);
        if (note) entry.note = note;
        byCode.set(c.codeId, entry);
        indices.push(entry);
      }
    }
  }
  return { chapters, indices, byCode };
}

/** Lowercase, drop Hebrew niqqud/punctuation and unify geresh/quote variants for matching. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/[\u05F3\u05F4'"`׳״]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Common aliases (English and Hebrew) that the official names do not contain. */
const ALIASES: Record<string, number[]> = {
  cpi: [120010],
  inflation: [120010],
  madad: [120010],
  "מדד": [120010],
  "אינפלציה": [120010],
  "יוקר המחיה": [120010],
  "core inflation": [120030, 110045],
  "home prices": [40010],
  "house prices": [40010],
  "housing prices": [40010],
  "מחירי דיור": [40010],
  "construction": [200010, 800010],
  "building inputs": [200010],
  "תשומות בנייה": [200010],
  "תשומות הבנייה": [200010],
  "מדד תשומות": [200010],
  ppi: [170030],
};

export interface SearchOptions {
  chapter?: string;
  limit?: number;
  includeInactive?: boolean;
}

export interface SearchHit extends CatalogIndex {
  score: number;
}

/**
 * Rank catalog entries against a free-text query in English or Hebrew (or a
 * numeric code). Every query token must appear in the English or Hebrew name,
 * subject or chapter; names weigh more than context, headline series more than
 * detailed ones, and active series more than discontinued ones.
 */
export function searchCatalog(catalog: Catalog, query: string, options: SearchOptions = {}): SearchHit[] {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const q = normalizeText(query);
  const pool = catalog.indices.filter(
    (i) => (!options.chapter || i.chapter_id === options.chapter) && (options.includeInactive || i.active),
  );
  if (!q) return [];

  if (/^\d{4,6}$/.test(q)) {
    const hit = catalog.byCode.get(Number(q));
    return hit ? [{ ...hit, score: 100 }] : [];
  }

  const aliasCodes = new Set(ALIASES[q] ?? []);
  const tokens = q.split(" ");
  const hits: SearchHit[] = [];
  for (const idx of pool) {
    const name = normalizeText(`${idx.name} ${idx.name_he}`);
    const context = normalizeText(`${idx.subject} ${idx.subject_he} ${idx.chapter} ${idx.chapter_he}`);
    let score = 0;
    if (aliasCodes.has(idx.code)) score += 60;
    const words = name.split(" ");
    let all = true;
    for (const t of tokens) {
      if (words.includes(t)) score += 10;
      else if (name.includes(t)) score += 6;
      else if (context.includes(t)) score += 2;
      else all = false;
    }
    if (!all && !aliasCodes.has(idx.code)) continue;
    if (name === q || normalizeText(idx.name) === q || normalizeText(idx.name_he) === q) score += 25;
    if (idx.level !== null) score += Math.max(0, 6 - idx.level);
    if (idx.active) score += 3;
    hits.push({ ...idx, score });
  }
  hits.sort((a, b) => b.score - a.score || (a.level ?? 99) - (b.level ?? 99) || a.code - b.code);
  return hits.slice(0, limit);
}
