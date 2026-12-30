import { notFound } from "next/navigation";
import { LearningPath } from "@/components/library/learning-path";
import { getSession } from "@/lib/auth-server";
import { isAdminEmail } from "@/lib/ai/models";
import { getUserProgress } from "@/lib/actions/progress";
import { getCourseWithContent } from "@/lib/db/queries/courses";
import { findCategoryLabel } from "@/lib/library/category";

interface PageProps {
  params: Promise<{ category: string; courseId: string }>;
}

export default async function LibraryCoursePage({ params }: PageProps) {
  const { category, courseId } = await params;
  const categoryLabel = findCategoryLabel(category);
  const session = await getSession();
  const userId = session?.user?.id;
  const course = await getCourseWithContent(courseId, userId);
  if (!categoryLabel || !course) notFound();

  const progress = await getUserProgress(course.id);
  return (
    <div className="mx-auto w-full max-w-2xl">
      <LearningPath
        key={`${course.id}:course`}
        course={course}
        completions={progress.completions}
        userId={userId}
        isAdmin={isAdminEmail(session?.user?.email)}
        libraryCategory={categoryLabel}
      />
    </div>
  );
}
