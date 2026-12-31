import { NextResponse } from "next/server"
import { supabaseCloudAdmin, supabaseCloudAuth } from "@/lib/supabaseCloudServer"

export const runtime = "nodejs"


async function authenticateSuperAdmin(request) {
  const auth = request.headers.get("authorization") || ""

  if (!auth.startsWith("Bearer ")) {
    return { error: "Authentication required", status: 401 }
  }

  const token = auth.slice(7).trim()

  if (!token) {
    return { error: "Authentication required", status: 401 }
  }

  const {
    data: { user },
    error: userError
  } = await supabaseCloudAuth.auth.getUser(token)

  if (userError || !user) {
    return { error: "Invalid or expired session", status: 401 }
  }

  const db = supabaseCloudAdmin

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("id, role, restaurant_id")
    .eq("id", user.id)
    .maybeSingle()

  if (profileError) {
    console.error("PROFILE LOOKUP ERROR:", profileError)
    return { error: "Unable to verify user role", status: 500 }
  }

  if (!profile || profile.role !== "super_admin") {
    return { error: "Super Admin access required", status: 403 }
  }

  return { user, db }
}

export async function GET(request) {
  try {
    const auth = await authenticateSuperAdmin(request)

    if (auth.error) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      )
    }

    const { db } = auth
    const { searchParams } = new URL(request.url)
    if (searchParams.get("type") === "users") {
      const { data: users, error: usersError } = await db
        .from("profiles")
        .select("id, email, phone, username, display_name, role, restaurant_id, restaurants!profiles_restaurant_id_fkey(name)")
        .in("role", ["admin", "staff"])
        .order("display_name", { ascending: true })
      if (usersError) {
        console.error("SUPER ADMIN USER LIST ERROR:", usersError)
        return NextResponse.json({ success: false, error: "Unable to load user list" }, { status: 400 })
      }
      return NextResponse.json({ success: true, users: users || [] }, { headers: { "Cache-Control": "no-store" } })
    }

    const { data: restaurants, error } = await db
      .from("restaurants")
      .select("id, name, status")
      .order("name", { ascending: true })

    if (error) {
      console.error("RESTAURANTS ERROR:", error)
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      restaurants: restaurants || []
    })
  } catch (error) {
    console.error("GET USERS ERROR:", error)
    return NextResponse.json(
      { success: false, error: error?.message || "Unable to load data" },
      { status: 500 }
    )
  }
}

export async function POST(request) {
  let createdUserId = null

  try {
    const auth = await authenticateSuperAdmin(request)

    if (auth.error) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      )
    }

    const { db } = auth
    const body = await request.json()

    const restaurantId = String(body?.restaurant_id || "").trim()
    const role = String(body?.role || "").trim().toLowerCase()
    const name = String(body?.name || "").trim()
    const email = String(body?.email || "").trim().toLowerCase()
    const phoneInput = String(body?.phone || "").trim().replace(/[\s()-]/g, "")
    const phone = phoneInput ? (phoneInput.startsWith("+") ? phoneInput : "+91" + phoneInput) : ""
    const username = String(body?.username || "").trim().toLowerCase()
    const password = String(body?.password || "")

    if (!restaurantId || !name || !username || (!email && !phone) || !password) {
      return NextResponse.json(
        {
          success: false,
          error: "Restaurant, name, username, at least one contact (phone or email), and password are required"
        },
        { status: 400 }
      )
    }

    if (!["admin", "staff"].includes(role)) {
      return NextResponse.json(
        { success: false, error: "Only Admin or Staff can be created here" },
        { status: 400 }
      )
    }

    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) return NextResponse.json({ success:false, error:"Enter a valid phone number with country code" }, { status:400 })
    if (username && !/^[a-z0-9._-]{3,32}$/.test(username)) return NextResponse.json({ success:false, error:"Username must be 3–32 characters (letters, numbers, dot, underscore or hyphen)" }, { status:400 })
    if (password.length < 8) {
      return NextResponse.json(
        { success: false, error: "Password must be at least 8 characters" },
        { status: 400 }
      )
    }

    const { data: restaurant, error: restaurantError } = await db
      .from("restaurants")
      .select("id, name, status")
      .eq("id", restaurantId)
      .maybeSingle()

    if (restaurantError || !restaurant) {
      return NextResponse.json(
        { success: false, error: "Restaurant not found" },
        { status: 400 }
      )
    }

    if (restaurant.status === "inactive") {
      return NextResponse.json(
        { success: false, error: "This restaurant is inactive" },
        { status: 400 }
      )
    }

    const { data: authData, error: createAuthError } =
      await db.auth.admin.createUser({
        ...(email ? { email, email_confirm: true } : {}),
        ...(phone ? { phone, phone_confirm: true } : {}),
        password,
        user_metadata: {
          name,
          username: username || null,
          phone: phone || null,
          role,
          restaurant_id: restaurantId
        }
      })

    if (createAuthError || !authData?.user) {
      console.error("AUTH USER CREATE ERROR:", createAuthError)
      return NextResponse.json(
        {
          success: false,
          error:
            createAuthError?.message ||
            "Unable to create authentication user"
        },
        { status: 400 }
      )
    }

    createdUserId = authData.user.id

    // Keep the profile row minimal and compatible with the existing schema:
    // id, role and restaurant_id are the fields used by the application.
    const { error: profileError } = await db
      .from("profiles")
      .upsert(
        {
          id: createdUserId,
          role,
          ...(email ? { email } : {}),
          ...(phone ? { phone } : {}),
          ...(username ? { username } : {}),
          display_name: name,
          restaurant_id: restaurantId
        },
        {
          onConflict: "id"
        }
      )

    if (profileError) {
      console.error("PROFILE CREATE ERROR:", profileError)

      await db.auth.admin.deleteUser(createdUserId)

      return NextResponse.json(
        {
          success: false,
          error: `User could not be linked to restaurant: ${profileError.message}`
        },
        { status: 400 }
      )
    }

    // Automatically establish restaurant ownership for newly-created Admins.
    // The profile.restaurant_id is the tenant link; restaurants.owner_id is
    // kept in sync so legacy owner_id-based pages/RLS continue to work.
    if (role === "admin") {
      const { error: ownerLinkError } = await db
        .from("restaurants")
        .update({ owner_id: createdUserId })
        .eq("id", restaurantId)
        .is("owner_id", null)

      if (ownerLinkError) {
        console.error("RESTAURANT OWNER LINK ERROR:", ownerLinkError)

        // Do not leave an Admin account that is only half-provisioned.
        await db.from("profiles").delete().eq("id", createdUserId)
        await db.auth.admin.deleteUser(createdUserId)

        return NextResponse.json(
          {
            success: false,
            error: `User was created but could not be linked as restaurant owner: ${ownerLinkError.message}`
          },
          { status: 400 }
        )
      }
    }

    return NextResponse.json({
      success: true,
      user: {
        id: createdUserId,
        email: email || null,
        phone: phone || null,
        username: username || null,
        role,
        restaurant_id: restaurantId
      }
    })
  } catch (error) {
    console.error("CREATE ADMIN STAFF ERROR:", error)

    if (createdUserId) {
      try {
        await adminClient().auth.admin.deleteUser(createdUserId)
      } catch {}
    }

    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Unable to create account"
      },
      { status: 500 }
    )
  }
}


export async function PATCH(request) {
  try {
    const auth = await authenticateSuperAdmin(request)
    if (auth.error) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    const { db, user: actor } = auth
    const body = await request.json()
    const userId = String(body?.user_id || "").trim()
    const password = String(body?.password || "")
    if (!userId || password.length < 8 || password.length > 128) {
      return NextResponse.json({ success: false, error: "Select a user and enter a password of at least 8 characters" }, { status: 400 })
    }
    if (userId === actor.id) return NextResponse.json({ success: false, error: "Use your own account security settings to change your password" }, { status: 400 })
    const { data: target, error: targetError } = await db.from("profiles").select("id, role").eq("id", userId).maybeSingle()
    if (targetError || !target || !["admin", "staff"].includes(target.role)) {
      return NextResponse.json({ success: false, error: "User not found or not eligible for password management" }, { status: 404 })
    }
    const { error } = await db.auth.admin.updateUserById(userId, { password })
    if (error) throw error
    return NextResponse.json({ success: true, message: "User password updated successfully" }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("SUPER ADMIN PASSWORD UPDATE ERROR:", error)
    return NextResponse.json({ success: false, error: error?.message || "Unable to update password" }, { status: 500 })
  }
}

export async function DELETE(request) {
  try {
    const auth = await authenticateSuperAdmin(request)
    if (auth.error) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    const { db, user: actor } = auth
    const { searchParams } = new URL(request.url)
    const userId = String(searchParams.get("user_id") || "").trim()
    if (!userId) return NextResponse.json({ success: false, error: "User ID is required" }, { status: 400 })
    if (userId === actor.id) return NextResponse.json({ success: false, error: "You cannot delete your own account" }, { status: 400 })
    const { data: target, error: targetError } = await db.from("profiles").select("id, role, restaurant_id").eq("id", userId).maybeSingle()
    if (targetError || !target || !["admin", "staff"].includes(target.role)) {
      return NextResponse.json({ success: false, error: "User not found or not eligible for deletion" }, { status: 404 })
    }
    if (target.role === "admin" && target.restaurant_id) {
      await db.from("restaurants").update({ owner_id: null }).eq("id", target.restaurant_id).eq("owner_id", userId)
    }
    const { error: deleteError } = await db.auth.admin.deleteUser(userId)
    if (deleteError) throw deleteError
    await db.from("profiles").delete().eq("id", userId)
    return NextResponse.json({ success: true, message: "User deleted successfully" }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("SUPER ADMIN USER DELETE ERROR:", error)
    return NextResponse.json({ success: false, error: error?.message || "Unable to delete user" }, { status: 500 })
  }
}
