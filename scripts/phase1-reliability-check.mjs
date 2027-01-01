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
  "supabase/migrations/20270101120000_qr_room_service_call_scope.sql",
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
const roomScopeMigration = fs.readFileSync(path.join(root, "supabase/migrations/20270101120000_qr_room_service_call_scope.sql"), "utf8")
checks.push(
  ["Advanced KDS enforces kitchen permission", kds.includes('requireStaffPermission(user, restaurantId, "kitchen")')],
  ["Operations Hub gates mutations with staff permissions", operations.includes("await requireStaffPermission(user, rid, permissionKey)")],
  ["Operations Hub restricts sensitive aggregate reads", operations.includes('["admin", "super_admin"].includes(role)')],
  ["QR order rejects invalid supplied sessions before create", qrCreate.includes("QR session is invalid or expired")],
  ["QR service request scopes room and table calls", qrService.includes('existingQuery.eq("room_id", session.source_id)') && qrService.includes('existingQuery.eq("table_id", session.source_id)')],
  ["Inventory API resolves tenant before permission check", inventoryAdjust.includes("resolveRestaurantForUser(user)") && inventoryAdjust.includes('requireStaffPermission(user, restaurantId, "inventory")')],
  ["Room service-call schema migration exists", roomScopeMigration.includes("ADD COLUMN IF NOT EXISTS room_id") && roomScopeMigration.includes("idx_restaurant_service_calls_restaurant_room_open")],
)
for (const [label, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
  failed ||= !ok;
}

if (failed) process.exit(1);
console.log("Phase 1 static reliability checks passed.");
