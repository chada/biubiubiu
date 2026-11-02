import {
  columnVisibilityFeature,
  createColumnHelper,
  createPaginatedRowModel,
  rowPaginationFeature,
  rowSelectionFeature,
  tableFeatures,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { ApiDevice, ApiGroup } from "./types";

// The desktop view renders visible cells; pagination and selection power both layouts.
export const deviceTableFeatures = tableFeatures({
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  paginatedRowModel: createPaginatedRowModel(),
});

export const deviceColumnHelper = createColumnHelper<typeof deviceTableFeatures, ApiDevice>();

export function devicePageIndex(requested: number, count: number, size: number): number {
  return Math.min(requested, Math.max(0, Math.ceil(count / size) - 1));
}

/** A bulk action must never include selected IDs hidden by the active filters. */
export function selectedVisibleDeviceIds(devices: ApiDevice[], selection: RowSelectionState): string[] {
  return devices.filter((device) => selection[device.id]).map((device) => device.id);
}

/** Keep the default group first, even when an API reload returns a different order. */
export function sortDeviceGroups(groups: ApiGroup[]): ApiGroup[] {
  return [...groups].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}
