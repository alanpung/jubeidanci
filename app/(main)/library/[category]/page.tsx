import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth-server";
import { isAdminEmail } from "@/lib/ai/models";
import {
  listCoursesWithLessonCounts,
  getStandaloneUnits,
} from "@/lib/db/queries/courses";
import { resolveCourseQuestionType } from "@/components/library/course-level-icon";
import type { CourseListItem, StandaloneUnitInfo } from "@/lib/content/types";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { CategoryCourseTile, CategoryUnitTile } from "@/components/library/category-course-tile";
import {
  OTHER_CATEGORY_LABEL,
  cefrRank,
  findCategoryLabel,
  getCourseCategoryLabel,
  getCourseHref,
} from "@/lib/library/category";

interface PageProps {
  params: Promise<{ category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const GRAMMAR_LABEL = "Grammar";

function byLevelThenTitle(
  a: { level: string | null; title: string },
  b: { level: string | null; title: string },
): number {
  const byLevel = cefrRank(a.level ?? "") - cefrRank(b.level ?? "");
  if (byLevel !== 0) return byLevel;
  return a.title.localeCompare(b.title, undefined, { numeric: true });
}

export default async function LibraryCategoryPage({
  params,
  searchParams,
}: PageProps) {
  const { category } = await params;
  const categoryLabel = findCategoryLabel(category);

  const session = await getSession();
  const userId = session?.user?.id;

  const [allCourses, standaloneUnits] = await Promise.all([
    listCoursesWithLessonCounts(undefined, userId, false),
    getStandaloneUnits(userId),
  ]);

  // Backward compatibility: the old flat URL /library/<courseId> (shared links,
  // bookmarks) now resolves to the nested /library/<type>/<courseId>.
  if (!categoryLabel) {
    let legacySegment = category;
    try {
      legacySegment = decodeURIComponent(category);
    } catch {
      // Malformed escape — fall through with the raw segment.
    }
    const legacyCourse =
      allCourses.find((c) => c.id === legacySegment) ?? null;
    if (!legacyCourse) notFound();
    const target = getCourseHref(
      legacyCourse,
      getCourseCategoryLabel(legacyCourse.title, legacyCourse.id),
    );
    // Keep any query string (e.g. ?unit=<unitId>) across the redirect.
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries((await searchParams) ?? {})) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (v != null) qs.set(key, v);
      }
    }
    const query = qs.toString();
    redirect(query ? `${target}?${query}` : target);
  }

  const categoryCourses =
    categoryLabel === OTHER_CATEGORY_LABEL
      ? allCourses.filter(
          (course) => resolveCourseQuestionType(course.title, course.id) === null,
        )
      : allCourses.filter(
          (course) =>
            resolveCourseQuestionType(course.title, course.id)?.label ===
            categoryLabel,
        );

  // Standalone (course-less) units have no type of their own; Grammar is
  // their natural home, so that folder page also lists them.
  const categoryUnits: StandaloneUnitInfo[] =
    categoryLabel === GRAMMAR_LABEL ? standaloneUnits : [];

  const courses = [...categoryCourses].sort(byLevelThenTitle);
  const units = [...categoryUnits].sort(byLevelThenTitle);
  const isEmpty = courses.length === 0 && units.length === 0;

  // Owners (and admins) get the per-cover manage menu; everyone else just
  // opens the course. Access rules are enforced by the course page itself.
  const isOwnerOf = (c: { isOwner?: boolean }) =>
    isAdminEmail(session?.user?.email) || !!c.isOwner;

  return (
    <div className="mx-auto w-full max-w-6xl">
      <Breadcrumb
        items={[
          { label: "Library", href: "/library" },
          { label: categoryLabel },
        ]}
        className="mb-5"
      />
      <h1 className="mb-4 text-2xl font-black text-lingo-text">
        {categoryLabel}
      </h1>

      {isEmpty ? (
        <p className="rounded-2xl border-2 border-dashed border-lingo-border p-8 text-center text-lingo-text-light">
          No {categoryLabel.toLowerCase()} courses are available yet.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 md:grid-cols-4">
          {courses.map((course: CourseListItem) => (
            <CategoryCourseTile
              key={course.id}
              course={course}
              categoryLabel={categoryLabel}
              href={getCourseHref(course, categoryLabel)}
              isOwner={isOwnerOf(course)}
            />
          ))}

          {units.map((unit) => (
            <CategoryUnitTile
              key={unit.id}
              unit={unit}
              isOwner={isOwnerOf(unit)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
