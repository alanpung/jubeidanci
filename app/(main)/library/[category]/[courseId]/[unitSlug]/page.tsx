import { notFound } from "next/navigation";
import { LearningPath } from "@/components/library/learning-path";
import { getSession } from "@/lib/auth-server";
import { isAdminEmail } from "@/lib/ai/models";
import { getUserProgress } from "@/lib/actions/progress";
import { getCourseWithContent } from "@/lib/db/queries/courses";
import { findCategoryLabel } from "@/lib/library/category";

interface PageProps {
  params: Promise<{ category: string; courseId: string; unitSlug: string }>;
}

export default async function LibraryUnitPage({ params }: PageProps) {
  const { category, courseId, unitSlug } = await params;
  const categoryLabel = findCategoryLabel(category);
  // Next can hand the raw, percent-encoded segment through (e.g. "Unit%201"),
  // so decode before matching — both "Unit 1" and "unit-1" must resolve.
  let unitSegment = unitSlug;
  try {
    unitSegment = decodeURIComponent(unitSlug);
  } catch {
    // Malformed escape: fall through with the raw segment.
  }
  const match = unitSegment.match(/^unit[-\s]?(\d+)$/i);
  if (!categoryLabel || !match) notFound();
  const unitIndex = Number(match[1]) - 1;
  const session = await getSession();
  const userId = session?.user?.id;
  const course = await getCourseWithContent(courseId, userId);
  if (!course || !course.units[unitIndex]) notFound();

  const progress = await getUserProgress(course.id);
  return (
    <div className="mx-auto w-full max-w-2xl">
      <LearningPath
        key={`${course.id}:${course.units[unitIndex].id}`}
        course={course}
        completions={progress.completions}
        userId={userId}
        isAdmin={isAdminEmail(session?.user?.email)}
        libraryCategory={categoryLabel}
        initialSelectedUnitId={course.units[unitIndex].id}
      />
    </div>
  );
}
