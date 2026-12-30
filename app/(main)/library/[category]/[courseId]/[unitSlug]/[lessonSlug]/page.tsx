import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth-server";
import { getCourseWithContent } from "@/lib/db/queries/courses";
import { findCategoryLabel } from "@/lib/library/category";
import { LessonView } from "@/app/(main)/lesson/[courseId]/[unitId]/[lessonIndex]/lesson-view";

interface PageProps {
  params: Promise<{
    category: string;
    courseId: string;
    unitSlug: string;
    lessonSlug: string;
  }>;
}

export default async function LibraryLessonPage({ params }: PageProps) {
  const { category, courseId, unitSlug, lessonSlug } = await params;
  const categoryLabel = findCategoryLabel(category);
  // Next can hand the raw, percent-encoded segment through (e.g. "Unit%201"),
  // so decode before matching — "Unit 1" and "unit-1" must both resolve.
  const decode = (segment: string) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  };
  const unitMatch = decode(unitSlug).match(/^unit[-\s]?(\d+)$/i);
  const lessonMatch = decode(lessonSlug).match(/^lesson[-\s]?(\d+)$/i);
  if (!categoryLabel || !unitMatch || !lessonMatch) notFound();

  const unitNumber = Number(unitMatch[1]);
  const lessonIndex = Number(lessonMatch[1]) - 1;
  const session = await getSession();
  const course = await getCourseWithContent(courseId, session?.user?.id);
  if (!course) notFound();

  const unit = course.units[unitNumber - 1];
  const lesson = unit?.lessons[lessonIndex];
  if (!unit || !lesson) notFound();

  return (
    <LessonView
      courseId={course.id}
      courseTitle={course.title}
      unitId={unit.id}
      unitNumber={unitNumber}
      libraryCategory={categoryLabel}
      lessonIndex={lessonIndex}
      totalLessons={unit.lessons.length}
      nextLessonTitle={unit.lessons[lessonIndex + 1]?.title ?? null}
      lesson={lesson}
      lessonTitle={lesson.title}
      unitTitle={unit.title}
      targetLanguage={course.targetLanguage}
      level={course.level}
    />
  );
}
