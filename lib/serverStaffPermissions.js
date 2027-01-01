import "server-only"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"

export async function hasStaffPermission(user, restaurantId, permissionKey) {
  const role = String(user?.role || "").toLowerCase()
  if (!user?.id || !restaurantId || !permissionKey) return false

  // Super Admin may operate across tenants. Restaurant Admin is restricted
  // to the tenant resolved from the authenticated profile, never request data.
  if (role === "super_admin") return true
  if (role === "admin") return String(user.restaurant_id || "") === String(restaurantId)
  if (role !== "staff" || String(user.restaurant_id || "") !== String(restaurantId)) return false

  const { data, error } = await supabaseCloudAdmin
    .from("staff_permissions")
    .select("enabled")
    .eq("restaurant_id", restaurantId)
    .eq("staff_id", user.id)
    .eq("permission_key", String(permissionKey).trim().toLowerCase())
    .maybeSingle()

  if (error) {
    console.error("STAFF PERMISSION LOOKUP FAILED:", {
      userId: user.id,
      restaurantId,
      permissionKey,
      code: error.code,
    })
    return false
  }
  return data?.enabled === true
}

export async function requireStaffPermission(user, restaurantId, permissionKey) {
  if (!(await hasStaffPermission(user, restaurantId, permissionKey))) {
    throw new Error(`Access denied: missing ${permissionKey} permission for this restaurant`)
  }
  return true
}

export async function requireSuperAdmin(user) {
  if (String(user?.role || "").toLowerCase() !== "super_admin") {
    throw new Error("Super Admin access required")
  }
  return true
}
