export const queueTabs = [
  { id: "ordering", label: "Needs Ordering", path: "/admin/reports/needs-ordering" },
  { id: "arrived", label: "Arrived", path: "/admin/inventory-receiving" },
  { id: "alerts", label: "Alerts", path: "/admin/inventory-alerts" },
] as const;

export type InventoryQueueTab = (typeof queueTabs)[number]["id"];
type Filters = Record<string, string | string[] | undefined>;

const boolean = ["1"];
const permittedChoices: Record<InventoryQueueTab, Record<string, string[]>> = {
  ordering: {
    focus: ["all", "blue", "red", "yellow"], view: ["table", "supplier"], sortDir: ["asc", "desc"],
    sortBy: ["priority", "sku", "name", "partNumber", "orderFrom", "manufacturer", "onHandQty", "orderedQty",
      "available", "minQty", "shortBy", "status", "openTechRequests", "reorderIgnored"],
    includeIgnored: boolean, includeOlderFlags: boolean,
  },
  arrived: { showCompleted: boolean },
  alerts: { status: ["open", "resolved", "all"], type: ["all", "NEGATIVE_ON_HAND", "BELOW_MIN", "TECH_REQUEST_ORDER"], perPage: ["10", "25", "50", "100"] },
};

export function queueRememberedFilters(tab: InventoryQueueTab, input: Filters) {
  const params = new URLSearchParams();
  for (const [key, choices] of Object.entries(permittedChoices[tab])) {
    const candidate = input[key];
    if (typeof candidate === "string" && choices.includes(candidate)) params.set(key, candidate);
  }
  return params.toString();
}

export function inventoryQueueHref(tab: InventoryQueueTab, remembered: string | undefined, search: string | undefined) {
  const stored = new URLSearchParams(remembered);
  const params = new URLSearchParams(queueRememberedFilters(tab, Object.fromEntries(stored)));
  // Search is carried in the link only. Never save typed search, account/location IDs, or messages.
  const query = search?.trim().slice(0, 160);
  if (query) params.set("q", query);
  const qs = params.toString();
  return queueTabs.find(({ id }) => id === tab)!.path + (qs ? "?" + qs : "");
}

const keyFor = (scope: string, tab: InventoryQueueTab) => `success-plus-inventory-queue-v1:${scope}:${tab}`;

export function readInventoryQueueViews(storage: Pick<Storage, "getItem">, scope: string) {
  return Object.fromEntries(queueTabs.map(({ id }) => [id, storage.getItem(keyFor(scope, id)) ?? undefined])) as Partial<Record<InventoryQueueTab, string>>;
}

export function rememberInventoryQueueVisit(
  storage: Pick<Storage, "setItem" | "removeItem">, scope: string,
  currentTab: InventoryQueueTab, currentFilters: string,
) {
  const key = keyFor(scope, currentTab);
  if (currentFilters) storage.setItem(key, currentFilters);
  else storage.removeItem(key); // Using Reset should discard the remembered view.
}
