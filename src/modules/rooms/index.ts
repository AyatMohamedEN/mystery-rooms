/**
 * Rooms module boundary.
 *
 * Confirmed rules:
 * - Fixed catalog of 10 living-room images, identical across all rounds.
 * - No furniture Boolean columns and no secret flag on catalog entries.
 * - Image display is strictly scoped to what the caller's role is authorized to receive.
 */

export const ROOM_CATALOG_SIZE = 10 as const;

export interface RoomCatalogSlot {
  sortOrder: number;
  label: string;
}

export const PLACEHOLDER_ROOM_SLOTS: readonly RoomCatalogSlot[] = Array.from(
  {length: ROOM_CATALOG_SIZE},
  (_, index) => ({
    sortOrder: index + 1,
    label: `Room ${index + 1}`,
  }),
);
