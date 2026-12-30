import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getCourseWithContent,
  listCoursesWithLessonCounts,
} from "@/lib/db/queries/courses";
import { getUserProgress } from "@/lib/actions/progress";
import { LearningPath } from "@/components/library/learning-path";
import { getSession } from "@/lib/auth-server";
import { isAdminEmail } from "@/lib/ai/models";
import {
  CourseCover,
  QUESTION_TYPE_LEGEND,
  resolveCourseQuestionType,
} from "@/components/library/course-level-icon";
import type { CourseListItem } from "@/lib/content/types";
import { Breadcrumb } from "@/components/ui/breadcrumb";

interface PageProps {
  params: Promise<{ category: string }>;
}

function getCategoryLabel(category: string): string | undefined {
  return QUESTION_TYPE_LEGEND.find(
    ({ label }) => label.toLowerCase() === decodeURIComponent(category).toLowerCase(),
  )?.label;
}

const LEVEL_RANK: Record<string, number> = {
  A1: 1,
  A2: 2,
  B1: 3,
  B2: 4,
  C1: 5,
  "C1/C2": 5,
  C2: 6,
};

function courseOrder(a: CourseListItem, b: CourseListItem): number {
  return (LEVEL_RANK[a.level.toUpperCase()] ?? 99) -
    (LEVEL_RANK[b.level.toUpperCase()] ?? 99) ||
    a.title.localeCompare(b.title, undefined, { numeric: true });
}

export default async function LibraryCategoryPage({ params }: PageProps) {
  const { category } = await params;
  const session = await getSession();
  const userId = session?.user?.id;
  const isAdmin = isAdminEmail(session?.user?.email);

  // Keep old /library/<courseId> links working, while the new hierarchy is
  // /library/<type>/<courseId>.
  const legacyCourse = await getCourseWithContent(category, userId);
  if (legacyCourse) {
    const progress = await getUserProgress(legacyCourse.id);
    return (
      <div className="mx-auto w-full max-w-2xl">
        <LearningPath
          course={legacyCourse}
          completions={progress.completions}
          userId={userId}
          isAdmin={isAdmin}
        />
      </div>
    );
  }

  const categoryLabel = getCategoryLabel(category);
  if (!categoryLabel) notFound();
  const courses = await listCoursesWithLessonCounts(undefined, userId, false);
  const categoryCourses = courses
    .filter(
      (course) =>
        resolveCourseQuestionType(course.title, course.id)?.label === categoryLabel,
    )
    .sort(courseOrder);

  return (
    <div className="mx-auto w-full max-w-6xl">
      <Breadcrumb
        items={[{ label: "Library", href: "/library" }, { label: categoryLabel }]}
        className="mb-5"
      />
      <h1 className="mb-4 text-2xl font-black text-lingo-text">{categoryLabel}</h1>
      {categoryCourses.length === 0 ? (
        <p className="rounded-2xl border-2 border-dashed border-lingo-border p-8 text-center text-lingo-text-light">
          No {categoryLabel.toLowerCase()} courses are available yet.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 md:grid-cols-4">
          {categoryCourses.map((course) => (
            <Link
              key={course.id}
              href={`/library/${encodeURIComponent(categoryLabel)}/${encodeURIComponent(course.id)}`}
              className="block transition-transform hover:-translate-y-0.5"
              aria-label={`Open ${course.title}`}
            >
              <CourseCover
                level={course.level}
                questionType={resolveCourseQuestionType(course.title, course.id)?.label}
                title={course.title}
                courseId={course.id}
                name={course.title}
                srsWordCount={course.srsWordCount}
              />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}