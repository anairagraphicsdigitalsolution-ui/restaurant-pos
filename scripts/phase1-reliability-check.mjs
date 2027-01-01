#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const required = [
  "app/order/page.js",
  "app/[slug]/pay/[type]/[id]/page.jsx",
  "app/[slug]/order/[type]/[id]/page.jsx",
  "app/track/[token]/page.jsx",
  "components/Sidebar.tsx",
  "components/AuthProvider.tsx",
  "components/AppUtilities.tsx",
  "android/app/src/main/java/in/anairapos/app/MainActivity.java",
  "electron/main.cjs",
  "lib/supabaseCloud.js",
  "lib/featureGateServer.js",
  "lib/pluginManager.js",
  "app/api/kds/advanced/route.js",
  "app/api/restaurant-operations/route.js",
  "app/api/orders/create/route.js",
  "app/api/public/qr-service-request/route.js",
  "app/api/inventory/adjust/route.js",
  "app/api/dashboard-add-table/route.js",
  "app/api/dashboard-add-room/route.js",
  "app/api/aggregator/runtime/route.js",
  "app/api/delivery/route.js",
  "app/api/dashboard/overview/route.js",
  "app/api/accounting/route.js",
  "app/api/restaurant/integrations/route.js",
  "app/api/anaira-suite/route.js",
  "supabase/migrations/20270101130000_qr_cancel_expiry_and_internal_rpc_permissions.sql",
  "scripts/build-all-release.ps1",
  "installer/Anaira-Restaurant-POS.iss",
  "lib/restaurantResolver.js",
];

let failed = false;
for (const rel of required) {
  const ok = fs.existsSync(path.join(root, rel));
  console.log(`${ok ? "PASS" : "FAIL"} ${rel}`);
  failed ||= !ok;
}

const order = fs.readFileSync(path.join(root, "app/order/page.js"), "utf8");
const checks = [
  ["Order drawer exists", order.includes("pos-navigation-drawer-layer")],
  ["Order menu button exists", order.includes('aria-label="Open navigation menu"')],
  ["Order back uses dashboard", order.includes('router.replace("/dashboard")')],
  ["Order drawer has role fallback", order.includes('role={role || "admin"}')],
];

const kds = fs.readFileSync(path.join(root, "app/api/kds/advanced/route.js"), "utf8")
const operations = fs.readFileSync(path.join(root, "app/api/restaurant-operations/route.js"), "utf8")
const qrCreate = fs.readFileSync(path.join(root, "app/api/orders/create/route.js"), "utf8")
const qrService = fs.readFileSync(path.join(root, "app/api/public/qr-service-request/route.js"), "utf8")
const inventoryAdjust = fs.readFileSync(path.join(root, "app/api/inventory/adjust/route.js"), "utf8")
const tenantResolver = fs.readFileSync(path.join(root, "lib/restaurantResolver.js"), "utf8")
const addTable = fs.readFileSync(path.join(root, "app/api/dashboard-add-table/route.js"), "utf8")
const addRoom = fs.readFileSync(path.join(root, "app/api/dashboard-add-room/route.js"), "utf8")
const aggregatorRuntime = fs.readFileSync(path.join(root, "app/api/aggregator/runtime/route.js"), "utf8")
const deliveryApi = fs.readFileSync(path.join(root, "app/api/delivery/route.js"), "utf8")
const dashboardOverview = fs.readFileSync(path.join(root, "app/api/dashboard/overview/route.js"), "utf8")
const accountingApi = fs.readFileSync(path.join(root, "app/api/accounting/route.js"), "utf8")
const integrationsApi = fs.readFileSync(path.join(root, "app/api/restaurant/integrations/route.js"), "utf8")
const anairaSuite = fs.readFileSync(path.join(root, "app/api/anaira-suite/route.js"), "utf8")
const buildAllRelease = fs.readFileSync(path.join(root, "scripts/build-all-release.ps1"), "utf8")
const qrSecurityMigration = fs.readFileSync(path.join(root, "supabase/migrations/20270101130000_qr_cancel_expiry_and_internal_rpc_permissions.sql"), "utf8")
checks.push(
  ["Advanced KDS enforces kitchen permission", kds.includes('requireStaffPermission(user, restaurantId, "kitchen")')],
  ["Operations Hub gates mutations with staff permissions", operations.includes("await requireStaffPermission(user, rid, permissionKey)")],
  ["Operations Hub restricts sensitive aggregate reads", operations.includes('["admin", "super_admin"].includes(role)')],
  ["QR order rejects invalid supplied sessions before create", qrCreate.includes("QR session is invalid or expired")],
  ["QR service request scopes room and table calls", qrService.includes('existingQuery.eq("room_id", session.source_id)') && qrService.includes('existingQuery.eq("table_id", session.source_id)')],
  ["Inventory API resolves tenant before permission check", inventoryAdjust.includes("resolveRestaurantForUser(user)") && inventoryAdjust.includes('requireStaffPermission(user, restaurantId, "inventory")')],
  ["Tenant resolver ignores user-editable tenant metadata", tenantResolver.includes("user.app_metadata?.restaurant_id") && !tenantResolver.includes("user.user_metadata?.restaurant_id")],
  ["Table setup uses trusted tenant resolver", addTable.includes("resolveRestaurantForUser(user)") && addTable.includes("resolved.restaurantId")],
  ["Room setup uses trusted tenant resolver", addRoom.includes("resolveRestaurantForUser(user)") && addRoom.includes("resolved.restaurantId")],
  ["Aggregator runtime enforces orders/settings permissions", aggregatorRuntime.includes("requireStaffPermission(user, restaurantId, permission)") && aggregatorRuntime.includes('"settings"')],
  ["Delivery API enforces orders permission", deliveryApi.includes('requireStaffPermission(user, restaurantId, "orders")')],
  ["Dashboard overview enforces reports permission", dashboardOverview.includes('requireStaffPermission(user, rid, "reports")')],
  ["Accounting read/write enforce reports permission", (accountingApi.match(/requireStaffPermission\(user, rid, "reports"\)/g) || []).length === 2],
  ["Aggregator integrations enforce settings permission", (integrationsApi.match(/requireStaffPermission\(user, restaurantId, "settings"\)/g) || []).length === 2],
  ["Anaira Suite actions enforce server-side permissions", anairaSuite.includes("await requireStaffPermission(user, rid, permissionKey)")],
  ["Windows release script points to the existing installer definition", buildAllRelease.includes("Anaira-Restaurant-POS.iss") && !buildAllRelease.includes("AnairaPOS-Setup.iss") && fs.existsSync(path.join(root, "installer/Anaira-Restaurant-POS.iss"))],
  ["QR cancellation rejects expired or reused tokens", qrSecurityMigration.includes("expires_at > now()") && qrSecurityMigration.includes("already used")],
  ["QR cancellation binds order to exact source", qrSecurityMigration.includes("source_type = v_session.source_type") && qrSecurityMigration.includes("source_id = v_session.source_id::text")],
  ["Internal trigger and worker RPCs are not public", qrSecurityMigration.includes("REVOKE ALL ON FUNCTION public.create_qr_service_notification() FROM PUBLIC, anon, authenticated") && qrSecurityMigration.includes("GRANT EXECUTE ON FUNCTION public.p0_4_process_aggregator_order")],
)
for (const [label, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  failed ||= !ok;
}

if (failed) process.exit(1);
console.log("Phase 1 static reliability checks passed.");
