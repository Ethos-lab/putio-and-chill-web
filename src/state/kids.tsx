/** What the profile in use may see: everything, or in a Kids profile only titles rated for the child's age (the
 * rating store looks them up as they're asked for, and the pages draw again as answers land). */
import { useMemo, useSyncExternalStore } from "react";
import type { CatalogItem } from "../api/tmdb";
import { certifications, type TitleRef } from "../lib/kids/certifications";
import { itemRef, kidsAccess, kidsChecking, kidsVisible, type KidsAccess } from "../lib/kids/kidsAccess";
import { useProfiles } from "./profiles";

export interface Kids {
  /** A Kids profile is in use (one not read yet, or unreadable, counts: age 0). */
  active: boolean;
  age?: number;
  access(ref: TitleRef | undefined): KidsAccess;
  visible<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined): T[];
  visibleItems(items: readonly CatalogItem[]): CatalogItem[];
  checking<T>(values: readonly T[], ref: (value: T) => TitleRef | undefined): boolean;
}

const answer = (ref: TitleRef) => certifications.answer(ref);
const noSubscription = () => () => {};
const noVersion = () => 0;

export function useKids(): Kids {
  const { kidsAge: age } = useProfiles();
  const active = age !== undefined;
  // Only a Kids profile draws again when a rating lands.
  const version = useSyncExternalStore(active ? certifications.subscribe : noSubscription, active ? certifications.getVersion : noVersion);
  return useMemo<Kids>(() => ({
    active,
    age,
    access: (ref) => kidsAccess(ref, age, answer),
    visible: (values, ref) => kidsVisible(values, ref, age, answer),
    visibleItems: (items) => kidsVisible(items, itemRef, age, answer),
    checking: (values, ref) => kidsChecking(values, ref, age, answer),
    // `version` makes a new value (and new lists) each time an answer lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [active, age, version]);
}
