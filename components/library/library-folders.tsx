"use client";

import type { ComponentType } from "react";
import Link from "next/link";
import {
  CourseCover,
  QUESTION_TYPE_LEGEND,
  resolveCourseQuestionType,
} from "@/components/library/course-level-icon";
import { LIBRARY_TYPE_ORDER } from "@/lib/content/question-types";
import { getCategoryHref } from "@/lib/library/category";

/** One folder tile: a type folder carrying the exercise `typeId` that decides
 *  its colour + symbol. */
interface FolderItem {
  key: string;
  label: string;
  typeId: string;
  Icon: ComponentType<{ className?: string }>;
}

/**
 * The "Library" section of /library.
 *
 * One folder per exercise type (Flashcards, Translation, …) — no "By Level"
 * toggle any more. Tapping a folder is a real link: it goes straight to
 * `/library/<type>`, which lists every course of that type. Picking a course
 * there opens the course page; nothing is opened in a pop-up window.
 *
 * Grammar is just another type folder here — no special hard-wired folder
 * (standalone units live on the Grammar page as well).
 */
export function LibraryFolders({
  showTitle = true,
  title = "Library",
}: {
  /** Show the section heading. */
  showTitle?: boolean;
  /** Heading text. Defaults to "Library". */
  title?: string;
}) {
  // The folder grid reads the SAME shared order the landing page teaches, so
  // the two surfaces can never drift apart. "Matching pairs" has no folder of
  // its own, so it is not part of the sequence.
  const folders: FolderItem[] = LIBRARY_TYPE_ORDER.map((id) => {
    const found = QUESTION_TYPE_LEGEND.find((f) => f.id === id);
    const visual = resolveCourseQuestionType(undefined, undefined, id);
    const label = found?.label ?? visual?.label ?? id;
    const Icon = found?.Icon ?? visual?.Icon;
    return { key: id, label, typeId: id, Icon };
  }).filter((f): f is FolderItem => Boolean(f.Icon));

  // Every folder uses the *same* 2-up / 4-up grid as the course covers, so a
  // folder tile is exactly as wide as the book cover you tap inside it.
  const gridClass = "grid grid-cols-2 gap-2.5 min-[480px]:grid-cols-4";

  return (
    <section className={showTitle ? "mt-8" : "mt-2"}>
      {showTitle && (
        <h2 className="mb-4 text-base font-bold text-lingo-text">{title}</h2>
      )}

      <div className={gridClass}>
        {folders.map((f) => (
          <Link
            key={f.key}
            href={getCategoryHref(f.label)}
            aria-label={f.label}
            title={f.label}
            className="group flex flex-col items-center gap-1.5 transition-transform hover:-translate-y-0.5 active:translate-y-0"
          >
            {/* The cover IS the link — the whole tile is the colour, so there
                is no white card and no white padding around it. The symbol
                sits left, the name to its right, inside the cover. */}
            <span className="block w-full transition-transform group-hover:scale-[1.04]">
              <CourseCover
                level={null}
                questionType={f.typeId}
                name={f.label}
                showLevel={false}
              />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
