"use client";

import type { CourseListItem, StandaloneUnitInfo } from "@/lib/content/types";
import { LibraryFolders } from "@/components/library/library-folders";

interface CourseBookShelfProps {
  /** Full catalog: every non-hidden course (public + private/VIP alike). */
  courses: CourseListItem[];
  /** Every non-hidden standalone unit (public + private/VIP alike). */
  units: StandaloneUnitInfo[];
  isAdmin: boolean;
  /** Owner ids for which the viewer is a VIP — grants access to the owner's
   *  private/VIP content without owning it. */
  vipOwnerIds?: string[];
}

/**
 * "My Books" folders on /library.
 *
 * The tile grid is a set of type folders (Flashcards, Translation, …). Each
 * folder is a plain link to `/library/<type>`, which lists the courses of
 * that type — no toggle, no pop-up window and no client-side state here.
 *
 * Course covers live on the type pages, where the per-cover controls (rename /
 * visibility / delete, the VIP lock) and the Grammar folder's standalone
 * units are rendered.
 */
export function CourseBookShelf({ courses, units }: CourseBookShelfProps) {
  // The catalogs are still passed by the page (other surfaces read them from
  // the same query); the folders no longer need them client-side.
  void courses;
  void units;

  return (
    <div>
      <LibraryFolders showTitle title="My Books" />
    </div>
  );
}
