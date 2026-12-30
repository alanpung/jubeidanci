import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth-server";
import { getCourseWithContent } from "@/lib/db/queries/courses";
import { resolveCourseQuestionType } from "@/components/library/course-level-icon";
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
  const unitMatch = unitSlug.match(/^unit[-\s]?(\d+)$/i);
  const lessonMatch = lessonSlug.match(/^lesson[-\s]?(\d+)$/i);
  if (!unitMatch || !lessonMatch) notFound();

  const unitNumber = Number(unitMatch[1]);
  const lessonIndex = Number(lessonMatch[1]) - 1;
  const session = await getSession();
  const course = await getCourseWithContent(courseId, session?.user?.id);
  if (
    !course ||
    resolveCourseQuestionType(course.title, course.id)?.label.toLowerCase() !==
      category.toLowerCase()
  ) {
    notFound();
  }

  const unit = course.units[unitNumber - 1];
  const lesson = unit?.lessons[lessonIndex];
  if (!unit || !lesson) notFound();

  return (
    <LessonView
      courseId={course.id}
      courseTitle={course.title}
      unitId={unit.id}
      unitNumber={unitNumber}
      libraryCategory={category}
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
