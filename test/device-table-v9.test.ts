import { constructTable, tableFeatures } from "@tanstack/table-core";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";
import { describe, expect, it } from "vitest";
import { devicePageIndex, deviceTableFeatures, selectedVisibleDeviceIds, sortDeviceGroups } from "../app/lib/device-table";
import type { ApiDevice, ApiGroup } from "../app/lib/types";

function device(id: string): ApiDevice {
  return {
    id, name: id, deviceKey: id, group: "default", groups: ["default"], mutedGroups: [],
    userId: null, platform: "test", disabled: false, pending: false,
    createdAt: 0, updatedAt: 0, lastSeenAt: null,
  };
}

const features = tableFeatures({
  coreReactivityFeature: storeReactivityBindings(),
  ...deviceTableFeatures,
});

describe("device table v9", () => {
  it("paginates the filtered rows and selects only the current page", () => {
    const data = Array.from({ length: 55 }, (_, index) => device(`device-${index}`));
    const table = constructTable({
      features,
      columns: [{ id: "name", header: "Name", cell: ({ row }) => row.original.name }],
      data,
      getRowId: (row) => row.id,
      initialState: { pagination: { pageIndex: 0, pageSize: 25 } },
    });

    expect(table.getPageCount()).toBe(3);
    expect(table.getRowModel().rows).toHaveLength(25);
    table.toggleAllPageRowsSelected(true);
    expect(table.getIsAllPageRowsSelected()).toBe(true);
    expect(table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()).toBe(false);
    expect(table.getSelectedRowIds()).toHaveLength(25);

    table.nextPage();
    expect(table.getRowModel().rows[0]?.id).toBe("device-25");
    expect(table.getIsAllPageRowsSelected()).toBe(false);
    table.getRowModel().rows[0]?.toggleSelected(true);
    expect(table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()).toBe(true);
    expect(table.getSelectedRowIds()).toContain("device-25");

    table.lastPage();
    expect(table.getRowModel().rows).toHaveLength(5);
    expect(table.getCanNextPage()).toBe(false);
    expect(table.getCanPreviousPage()).toBe(true);
  });

  it("keeps bulk actions scoped to visible IDs and clamps a shrunken last page", () => {
    const visible = [device("a"), device("b")];
    expect(selectedVisibleDeviceIds(visible, { a: true, hidden: true })).toEqual(["a"]);
    expect(devicePageIndex(3, 20, 25)).toBe(0);
    expect(devicePageIndex(3, 60, 25)).toBe(2);
  });

  it("retains default-first, name-ascending group order without mutating input", () => {
    const groups: ApiGroup[] = [
      { id: 2, name: "zeta", isDefault: false, deviceCount: 0, createdAt: 0 },
      { id: 3, name: "alpha", isDefault: false, deviceCount: 0, createdAt: 0 },
      { id: 1, name: "default", isDefault: true, deviceCount: 0, createdAt: 0 },
    ];
    expect(sortDeviceGroups(groups).map((group) => group.name)).toEqual(["default", "alpha", "zeta"]);
    expect(groups[0].name).toBe("zeta");
  });
});
