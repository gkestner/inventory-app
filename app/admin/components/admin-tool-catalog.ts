import { Permission as P } from "@prisma/client";
import type { Permission } from "@prisma/client";
import type { LoadedPermissions } from "@/app/lib/permissions";
import { getOfficeActions, getStoreActions, getStoreComplianceActions } from "@/app/lib/role-workspaces";
import { canOpenMaintenanceHub } from "@/app/lib/maintenance-access";
import { accountingCapabilities } from "@/app/admin/accounting/access";

export type AdminToolGroup = "Workspaces" | "Inventory" | "Accounting" | "Maintenance" | "Reports" | "Administration";

export type AdminTool = {
  title: string;
  href: string;
  group: AdminToolGroup;
  description: string;
  aliases?: string;
};

type CatalogEntry = AdminTool & { needs: readonly Permission[] | "admin-entry" | "accounting" };
type PermissionSet = Pick<LoadedPermissions, "allowAll" | "permissions">;

const itemView = [P.ADMIN_VIEW_ITEMS, P.ADMIN_EDIT_ITEMS];
const items = [...itemView, P.ADMIN_IMPORT_EXPORT_ITEMS];
const workOrders = [P.ADMIN_VIEW_WORK_ORDERS, P.ADMIN_EDIT_WORK_ORDERS, P.ADMIN_DELETE_WORK_ORDERS];
const workOrderSetup = [P.ADMIN_VIEW_WORK_ORDERS, P.ADMIN_EDIT_WORK_ORDERS];
const liveOrders = [P.VIEW_LIVE_ORDERS, ...workOrderSetup];
const users = [P.ADMIN_VIEW_USERS, P.ADMIN_EDIT_USERS];
const checkout = [P.VIEW_CHECKOUT, P.CREATE_CHECKOUT];
const tickets = [P.ADMIN_VIEW_MAINTENANCE_TICKETS, P.ADMIN_EXPORT_MAINTENANCE_TICKETS];
const pm = [P.ADMIN_VIEW_PREVENTATIVE_MAINTENANCE];
const requests = [P.ADMIN_VIEW_MAINTENANCE_REQUESTS];
const vehicles = [P.ADMIN_VIEW_COMPANY_VEHICLES, P.CREATE_COMPANY_VEHICLE_INFO, P.EDIT_COMPANY_VEHICLE_INFO];
const consumption = [...itemView, P.ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS];
const reportsHub = [...itemView, ...pm, ...requests, P.ADMIN_VIEW_REPORT_SLA_BREACHES, P.ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
  P.ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS, P.ADMIN_VIEW_REPORT_PM_COMPLIANCE, P.ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
  P.ADMIN_VIEW_REPORT_FLEET_TCO, P.ADMIN_VIEW_REPORT_PERMISSION_COVERAGE, P.ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS];

function entry(group: AdminToolGroup, title: string, href: string, description: string, needs: CatalogEntry["needs"], aliases?: string): CatalogEntry {
  return { group, title, href, description, needs, aliases };
}

const workspaces = {
  office: { group: "Workspaces", title: "Office Workspace", href: "/office", description: "Open office shortcuts for ordering, receiving, and suppliers.", aliases: "inventory purchasing" },
  store: { group: "Workspaces", title: "Store Workspace", href: "/store", description: "Open assigned store requests and compliance tools.", aliases: "restaurant location" },
  maintenance: { group: "Workspaces", title: "Maintenance Workspace", href: "/maintenance", description: "Open the Maintenance Hub for work orders, parts, and equipment.", aliases: "technician maintenance view" },
  compliance: { group: "Maintenance", title: "Store Compliance", href: "/store/compliance", description: "Open compliance checklists and temperature tools assigned to your stores." },
} satisfies Record<string, AdminTool>;

const tools = [
  entry("Workspaces", "Accounting Workspace", "/admin/accounting", "Start work order accounting and review invoice and report tools.", "accounting", "billing finance back office"),
  entry("Workspaces", "My Dashboard", "/dashboard", "Return to the main dashboard for your account.", "admin-entry", "personal home"),
  entry("Inventory", "Items", "/admin/items", "Find parts, stock on hand, costs, and supplier details.", items, "inventory catalog sku part number"),
  entry("Inventory", "Inventory Orders", "/admin/inventory-orders", "Create purchase orders or review order history.", itemView, "purchase order order arrivals"),
  entry("Inventory", "Receiving Queue", "/admin/inventory-receiving", "Review deliveries that still need to be added to inventory.", itemView, "received arrived inbound stock"),
  entry("Inventory", "Live Orders", "/admin/live-orders", "Follow ordered, arrived, and completed purchases.", liveOrders, "live board"),
  entry("Inventory", "Inventory Alerts", "/admin/inventory-alerts", "Review open stock alerts and requests to order more.", itemView, "shortage low stock flags"),
  entry("Inventory", "AI Price Lookup", "/admin/price-lookup", "Look up parts pricing and suppliers by part number.", itemView, "purchase sourcing supplier"),
  entry("Inventory", "Scanner Count", "/maintenance/scanner-count", "Find and count parts by scanning labels.", itemView, "physical inventory barcode count"),
  entry("Inventory", "Quick Count Editor", "/maintenance/room-diagrams/quick-count", "Update stock counts for parts in their storage locations.", [P.EDIT_QUICK_COUNT, P.ADMIN_EDIT_ITEMS], "room diagram audit"),
  entry("Inventory", "Room Diagrams", "/maintenance/room-diagrams", "Find parts, shelves, and storage bins.", [...itemView, ...pm, P.VIEW_ROOM_DIAGRAMS, P.VIEW_PREVENTATIVE_MAINTENANCE, P.EDIT_QUICK_COUNT], "bins warehouse parts map"),
  entry("Inventory", "Read-Only Parts Inventory", "/maintenance/inventory", "Browse current parts inventory without making changes.", [...items, ...checkout, P.VIEW_INVENTORY], "parts stock search maintenance technician"),
  entry("Inventory", "Checkout History", "/maintenance/checkout/history", "Find previous parts checkout, return, and invoice records.", checkout, "parts tickets receipts returns"),
  entry("Accounting", "Invoices", "/admin/invoices", "Find invoices or manage invoice generation.", [P.ADMIN_EDIT_ITEMS], "invoicing billing"),
  entry("Accounting", "Manual Invoice Entry", "/admin/invoices/manual-entry", "Open the existing manual invoice entry tool.", [P.ADMIN_EDIT_ITEMS], "miscellaneous billing charges"),
  entry("Accounting", "Invoice Batch Print", "/admin/invoices/print-batch", "Prepare multiple existing invoices for printing.", [P.ADMIN_EDIT_ITEMS], "pdf invoice reports bulk"),
  entry("Maintenance", "Work Orders", "/admin/work-orders", "Review and manage office work orders.", workOrders, "technician jobs submitted"),
  entry("Maintenance", "My Work Orders", "/maintenance/work-orders", "Open your own technician work orders.", [P.VIEW_WORK_ORDERS], "user technician jobs"),
  entry("Maintenance", "Maintenance Requests", "/admin/maintenance-requests", "Review incoming store requests and assignments.", requests, "service queue store issues"),
  entry("Maintenance", "Parts Checkout Tickets", "/admin/maintenance-tickets", "Review existing parts tickets and invoice status.", tickets, "maintenance tickets charge history"),
  entry("Maintenance", "Parts Ticket Export", "/admin/maintenance-tickets/export", "Open the existing export tool for parts ticket records.", tickets, "checkout export csv excel"),
  entry("Maintenance", "Preventive Maintenance", "/admin/preventative-maintenance", "Review preventive maintenance records by store.", pm, "preventative service pm"),
  entry("Maintenance", "Compliance & Testing", "/admin/preventative-maintenance/compliance", "Review compliance lists and notification reminders.", pm, "backflow grease trap boiler fire testing notification reminders"),
  entry("Maintenance", "PM Scheduler", "/admin/work-orders/schedules", "Open scheduled work order setup.", workOrderSetup, "preventative maintenance schedule recurring"),
  entry("Maintenance", "Company Vehicles", "/admin/company-vehicles", "Find company vehicle and maintenance records.", vehicles, "fleet odometer mileage"),
  entry("Maintenance", "Equipment Tracking", "/admin/equipment-tracking", "Find installed equipment and its store history.", [P.ADMIN_VIEW_EQUIPMENT_TRACKING], "asset serial warranty"),
  entry("Maintenance", "Temperature Dashboard", "/maintenance/temperature-dashboard", "Review store sensor readings and temperature alerts.", [P.ADMIN_VIEW_TEMPERATURE_DASHBOARD, P.VIEW_TEMPERATURE_DASHBOARD], "mocreo refrigeration cooler freezer"),
  entry("Maintenance", "Travel Logs", "/admin/travel-log", "Open office travel and mileage records.", [...workOrders, P.VIEW_WORK_ORDERS, P.CREATE_WORK_ORDERS, P.CREATE_WORK_ORDERS_FOR_OTHERS, P.UPDATE_OWN_WORK_ORDERS, P.SUBMIT_OWN_WORK_ORDERS], "vehicle trips mileage"),
  entry("Reports", "Reports Hub", "/admin/reports", "Browse reports in the existing report directory.", reportsHub, "directory dashboards excel"),
  entry("Reports", "Create Report", "/admin/reports/create", "Open the report builder.", reportsHub, "custom report"),
  entry("Reports", "Items Needing Order", "/admin/reports/needs-ordering", "Review below-minimum stock and items flagged for reorder.", itemView, "shortage reorder needs ordering"),
  entry("Reports", "Checkout Orders Report", "/admin/reports/checkout-orders", "Search and export past checkout tickets.", itemView, "charges history parts"),
  entry("Reports", "Items Not Checked Out", "/admin/reports/items-not-checked-out", "Find inventory with no use in the selected date range.", itemView, "unused stale inventory"),
  entry("Reports", "Min Qty Differences", "/admin/reports/min-qty-differences", "Compare configured minimums with suggested quantities.", itemView, "reorder level"),
  entry("Reports", "Item Cost History", "/admin/reports/item-cost-history", "Compare historical item costs.", itemView, "price changes"),
  entry("Reports", "Scanner Count Untouched Parts", "/admin/reports/scanner-count-untouched", "Find parts not checked during the current scanner pass.", itemView, "unscanned cycle count"),
  entry("Reports", "Parts Consumption + Cost", "/admin/reports/parts-consumption-costs", "Compare part quantities and spend by store.", consumption, "usage dollars"),
  entry("Reports", "Parts Checked Out by Location", "/admin/reports/parts-checkout-by-location", "See parts and internal cost by location.", consumption, "location detail spend"),
  entry("Reports", "Location Charges", "/admin/reports/location-charges", "Review charges by store.", itemView, "accounting invoices charges"),
  entry("Reports", "Work Order Costs", "/admin/reports/work-order-costs", "Review the cost of work done by location.", itemView, "labor mileage accounting"),
  entry("Reports", "Maintenance Requests Report", "/admin/reports/maintenance-requests", "Report on store maintenance requests.", requests, "service tickets"),
  entry("Reports", "Preventive Maintenance Report", "/admin/reports/preventative-maintenance", "Report on preventive work by store.", pm, "pm preventative"),
  entry("Reports", "Compliance History", "/admin/reports/compliance-history", "Find logged compliance and test records.", [...pm, P.ADMIN_VIEW_REPORT_PM_COMPLIANCE], "inspection records"),
  entry("Reports", "PM Compliance Report", "/admin/reports/pm-compliance", "Compare preventative maintenance compliance.", [P.ADMIN_VIEW_REPORT_PM_COMPLIANCE], "scheduled work adherence"),
  entry("Reports", "SLA Breaches", "/admin/reports/sla-breaches", "Identify overdue service response and resolution.", [P.ADMIN_VIEW_REPORT_SLA_BREACHES], "overdue targets"),
  entry("Reports", "Technician Workload", "/admin/reports/technician-workload", "Compare technician assignments and activity.", [P.ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD], "employee capacity"),
  entry("Reports", "Temperature Incidents", "/admin/reports/temperature-incidents", "Review and compare temperature incidents.", [P.ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS], "sensor violations"),
  entry("Reports", "Fleet Total Cost", "/admin/reports/fleet-tco", "Review total vehicle cost of ownership.", [P.ADMIN_VIEW_REPORT_FLEET_TCO], "vehicles fleet tco mileage"),
  entry("Reports", "Permission Coverage", "/admin/reports/permission-coverage", "Review how permissions are assigned.", [P.ADMIN_VIEW_REPORT_PERMISSION_COVERAGE], "security access"),
  entry("Reports", "Notification Effectiveness", "/admin/reports/notification-effectiveness", "Review notification delivery and engagement.", [P.ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS], "alerts report"),
  entry("Administration", "Users", "/admin/users", "Manage employee accounts and assignments.", users, "people security employee"),
  entry("Administration", "Locations", "/admin/locations", "Manage the store and location directory.", [P.ADMIN_VIEW_LOCATIONS, P.ADMIN_EDIT_LOCATIONS], "stores branches"),
  entry("Administration", "Suppliers", "/admin/suppliers", "Find and maintain supplier records.", [P.ADMIN_VIEW_SUPPLIERS, P.ADMIN_EDIT_SUPPLIERS], "vendor contacts"),
  entry("Administration", "Roles", "/admin/roles", "Review and manage access roles.", [P.ADMIN_EDIT_USERS], "security rbac"),
  entry("Administration", "Permission Titles", "/admin/access-titles", "Review and manage titles used to assign access.", [P.ADMIN_EDIT_USERS], "security rbac"),
  entry("Administration", "Permission Diagnostics", "/admin/permission-diagnostics", "Inspect effective access for troubleshooting.", users, "debug rbac security audit"),
  entry("Administration", "Audit Trail", "/admin/audit", "Review recorded app changes.", users, "logs history change audit"),
  entry("Administration", "Work Order Checklists", "/admin/work-orders/checklists", "Review or configure technician checklists.", workOrderSetup, "setup equipment"),
  entry("Administration", "Notifications", "/notifications", "Open your notification inbox.", "admin-entry", "messages alerts"),
  entry("Administration", "Settings", "/settings", "Open your own settings and preferences.", "admin-entry", "profile theme preferences"),
];

export function permitsTool(perms: PermissionSet, needs: readonly Permission[]) {
  return perms.allowAll || needs.some((permission) => perms.permissions.has(permission));
}

// Filter on the server. The client receives only destinations the current viewer can use.
export function getAdminTools(perms: LoadedPermissions): AdminTool[] {
  const authorized = tools
    .filter(({ needs }) => needs === "admin-entry" || (needs === "accounting" ? accountingCapabilities(perms).canOpen : permitsTool(perms, needs)))
    .map(({ title, href, group, description, aliases }) => ({ title, href, group, description, aliases }));
  return [
    ...(getOfficeActions(perms).length ? [workspaces.office] : []),
    ...(getStoreActions(perms).length ? [workspaces.store] : []),
    ...(canOpenMaintenanceHub(perms) ? [workspaces.maintenance] : []),
    ...authorized,
    ...(getStoreComplianceActions(perms).length ? [workspaces.compliance] : []),
  ];
}

export const attentionPermissions = { inventory: itemView, workOrders, requests, tickets };
