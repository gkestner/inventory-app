export type ComplianceCreateLocation = {
  id: string;
  name: string;
  locationNumber: string | null;
  defaultHidden: boolean;
};

export function defaultComplianceLocationIds(locations: ReadonlyArray<{ id: string; defaultHidden: boolean }>) {
  return locations.filter((location) => !location.defaultHidden).map(({ id }) => id);
}

export function planComplianceCreateLocations(
  activeLocations: ReadonlyArray<{ id: string }>,
  assignedIds: string[] | undefined,
) {
  const active = new Set(activeLocations.map(({ id }) => id));
  const assigned = assignedIds === undefined ? undefined : new Set(assignedIds);
  if (assigned && [...assigned].some((id) => !active.has(id))) return null;
  return {
    rows: activeLocations.map(({ id: locationId }) => ({ locationId, hidden: assigned ? !assigned.has(locationId) : false })),
    explicitlyAssignedIds: assigned ? [...assigned] : [],
  };
}
