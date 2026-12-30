import { notFound } from "next/navigation";
import { LearningPath } from "@/components/library/learning-path";
import { getSession } from "@/lib/auth-server";
import { isAdminEmail } from "@/lib/ai/models";
import { getUserProgress } from "@/lib/actions/progress";
import { getCourseWithContent } from "@/lib/db/queries/courses";
import { resolveCourseQuestionType } from "@/components/library/course-level-icon";

interface PageProps {
  params: Promise<{ category: string; courseId: string; unitSlug: string }>;
}

export default async function LibraryUnitPage({ params }: PageProps) {
  const { category, courseId, unitSlug } = await params;
  const match = unitSlug.match(/^unit[-\s]?(\d+)$/i);
  if (!match) notFound();
  const unitIndex = Number(match[1]) - 1;
  const session = await getSession();
  const userId = session?.user?.id;
  const course = await getCourseWithContent(courseId, userId);
  if (
    !course ||
    resolveCourseQuestionType(course.title, course.id)?.label.toLowerCase() !==
      category.toLowerCase() ||
    !course.units[unitIndex]
  ) {
    notFound();
  }

  const progress = await getUserProgress(course.id);
  return (
    <div className="mx-auto w-full max-w-2xl">
      <LearningPath
        key={`${course.id}:${course.units[unitIndex].id}`}
        course={course}
        completions={progress.completions}
        userId={userId}
        isAdmin={isAdminEmail(session?.user?.email)}
        libraryCategory={category}
        initialSelectedUnitId={course.units[unitIndex].id}
      />
    </div>
  );
}
