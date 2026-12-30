import {
  QUESTION_TYPE_LEGEND,
  resolveCourseQuestionType,
} from "@/components/library/course-level-icon";

/** The folder a course belongs to when its title/id matches no exercise type.
 *  Mirrors the fallback the library shelves used so "Other" is always a real,
 *  reachable category page. */
export const OTHER_CATEGORY_LABEL = "Other";

/** Display label of the type folder a course lives in, e.g. "Translation". */
export function getCourseCategoryLabel(
  title?: string | null,
  courseId?: string | null,
): string {
  return (
    resolveCourseQuestionType(title, courseId)?.label ?? OTHER_CATEGORY_LABEL
  );
}

/** `/library/<type>` — the folder's page listing every course of that type. */
export function getCategoryHref(category: string): string {
  return `/library/${encodeURIComponent(category)}`;
}

/** `/library/<type>/<courseId>` — a course opened from its type folder. */
export function getCourseHref(
  course: { id: string; title?: string | null },
  category?: string | null,
): string {
  const label = category ?? getCourseCategoryLabel(course.title, course.id);
  return `${getCategoryHref(label)}/${encodeURIComponent(course.id)}`;
}

/** CEFR levels in order; a combined C1/C2 sorts between C1 and C2. */
const LEVEL_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

/** Sort rank for a CEFR level. Unlevelled items sink to the bottom.
 *  Server-safe: the type pages sort on the server and must not import the
 *  client-side `levelRank` helper. */
export function cefrRank(level?: string | null): number {
  const key = (level || "").toUpperCase().trim();
  if (key === "C1/C2") return LEVEL_ORDER.indexOf("C1") + 0.5;
  const idx = LEVEL_ORDER.indexOf(key as (typeof LEVEL_ORDER)[number]);
  return idx === -1 ? LEVEL_ORDER.length : idx;
}

/** Resolve a URL `[category]` segment to its canonical label (or undefined). */
export function findCategoryLabel(segment: string): string | undefined {
  const needle = decodeURIComponent(segment).trim().toLowerCase();
  if (needle === OTHER_CATEGORY_LABEL.toLowerCase()) {
    return OTHER_CATEGORY_LABEL;
  }
  return QUESTION_TYPE_LEGEND.find(
    ({ label }) => label.toLowerCase() === needle,
  )?.label;
}
