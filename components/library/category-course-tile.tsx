"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CourseListItem, StandaloneUnitInfo } from "@/lib/content/types";
import { CourseCover } from "@/components/library/course-level-icon";
import { deleteCourse, deleteUnit } from "@/lib/actions/units";
import {
  VisibilityBadge,
  CoverEditButton,
  UnitMenuButton,
} from "@/components/library/book-parts";

/**
 * One cover inside a type folder (/library/<type>).
 *
 * Every entry is a link into the course (or standalone unit). The owner keeps
 * the rename / visibility / delete menu that used to live in the folder
 * pop-up, and every cover carries its public / VIP / hidden badge. There is no
 * lock: tapping a cover always goes to the nested course page, which enforces
 * its own access rules.
 */
export function CategoryCourseTile({
  course,
  categoryLabel,
  href,
  isOwner,
}: {
  course: CourseListItem;
  /** Type label the covers are rendered in, e.g. "Translation". */
  categoryLabel: string;
  href: string;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [removed, setRemoved] = useState(false);

  if (removed) return null;

  function destroy() {
    if (
      !window.confirm(
        `Delete "${course.title}" permanently?\n\nThis removes the course from the library for everyone. Its units stay, but become standalone units. This cannot be undone.`,
      )
    ) {
      return;
    }
    startTransition(async () => {
      try {
        const res = await deleteCourse(course.id);
        if (res.success) {
          setRemoved(true);
          router.refresh();
        } else alert(res.error);
      } catch (err) {
        alert(err instanceof Error ? err.message : "Failed to delete course");
      }
    });
  }

  return (
    <div className="relative w-full">
      <Link
        href={href}
        title={course.title}
        aria-label={`Open ${course.title}`}
        className="block transition-transform hover:-translate-y-0.5"
      >
        <CourseCover
          level={course.level}
          questionType={categoryLabel}
          title={course.title}
          courseId={course.id}
          name={course.title}
          srsWordCount={course.srsWordCount}
        />
      </Link>

      <div className="absolute left-1.5 top-1.5 z-20">
        <VisibilityBadge visibility={course.visibility} />
      </div>

      {isOwner ? (
        <div className="absolute left-1.5 bottom-1.5 z-20">
          <CoverEditButton
            course={course}
            onDeleteForever={destroy}
            deletePending={pending}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A standalone (course-less) unit tile in the Grammar folder. */
export function CategoryUnitTile({
  unit,
  isOwner,
}: {
  unit: StandaloneUnitInfo;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [removed, setRemoved] = useState(false);

  if (removed) return null;

  function destroy() {
    if (
      !window.confirm(
        `Delete "${unit.title}" permanently?\n\nThis removes the unit from the library for everyone. This cannot be undone.`,
      )
    ) {
      return;
    }
    deleteUnit(unit.id).then((res) => {
      if (res.success) {
        setRemoved(true);
        router.refresh();
      } else alert(res.error);
    });
  }

  return (
    <div className="relative w-full">
      <Link
        href={`/unit/${unit.id}`}
        title={unit.title}
        aria-label={`Open ${unit.title}`}
        className="block transition-transform hover:-translate-y-0.5"
      >
        <CourseCover
          level={unit.level}
          questionType="mix"
          title={unit.title}
          courseId={unit.id}
          name={unit.title}
          srsWordCount={unit.srsWordCount}
        />
      </Link>

      <div className="absolute left-1.5 top-1.5 z-20">
        <VisibilityBadge visibility={unit.visibility} />
      </div>

      {isOwner ? (
        <div className="absolute right-1.5 bottom-1.5 z-20">
          <UnitMenuButton
            unitId={unit.id}
            unitTitle={unit.title}
            onDeleteForever={destroy}
          />
        </div>
      ) : null}
    </div>
  );
}
