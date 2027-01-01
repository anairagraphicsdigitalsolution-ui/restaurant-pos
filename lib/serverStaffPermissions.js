import "server-only"
import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { resolveRestaurantForUser } from "@/lib/restaurantResolver"

export async function hasStaffPermission(user, restaurantId, permissionKey) {
  const role = String(user?.role || "").toLowerCase()
  const targetRestaurantId = String(restaurantId || "")
  let userRestaurantId = String(user?.restaurant_id || "")
  if (!userRestaurantId && role !== "super_admin" && user?.id) {
    const resolved = await resolveRestaurantForUser(user)
    userRestaurantId = String(resolved?.restaurantId || "")
  }
  const key = String(permissionKey || "").trim().toLowerCase()

  if (!user?.id || !targetRestaurantId || !key) return false
  if (role === "super_admin") return true

  // Never let an Admin/Staff permission check authorize another tenant.
  if (!["admin", "staff"].includes(role) || userRestaurantId !== targetRestaurantId) {
    return false
  }
  if (role === "admin") return true

  const { data, error } = await supabaseCloudAdmin
    .from("staff_permissions")
    .select("enabled")
    .eq("restaurant_id", targetRestaurantId)
    .eq("staff_id", user.id)
    .eq("permission_key", key)
    .maybeSingle()

  if (error) {
    console.error("STAFF PERMISSION LOOKUP FAILED:", {
      userId: user.id,
      restaurantId: targetRestaurantId,
      permissionKey: key,
      code: error.code,
    })
    return false
  }
  return data?.enabled === true
}

export async function requireStaffPermission(user, restaurantId, permissionKey) {
  if (!(await hasStaffPermission(user, restaurantId, permissionKey))) {
    throw new Error(`Staff permission required: ${permissionKey}`)
  }
  return true
}

export async function requireSuperAdmin(user) {
  if (String(user?.role || "").toLowerCase() !== "super_admin") {
    throw new Error("Super Admin access required")
  }
  return true
}
