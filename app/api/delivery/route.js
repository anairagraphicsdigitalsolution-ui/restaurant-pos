import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { requireApiUser } from "@/lib/serverAuth"
import { requireFeature } from "@/lib/featureGateServer"
import { requireStaffPermission } from "@/lib/serverStaffPermissions"

export const runtime = "nodejs"

const money = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`

async function resolveRestaurant(userId) {
  const { data: profile } = await supabaseCloudAdmin
    .from("profiles")
    .select("restaurant_id,role")
    .eq("id", userId)
    .maybeSingle()

  if (profile?.restaurant_id) return { restaurantId: profile.restaurant_id, role: profile.role || "" }

  const { data: restaurant } = await supabaseCloudAdmin
    .from("restaurants")
    .select("id")
    .eq("owner_id", userId)
    .limit(1)
    .maybeSingle()

  return { restaurantId: restaurant?.id || null, role: profile?.role || "admin" }
}

function clean(value, maxLen = 200) {
  return String(value ?? "")
    .replace(/\r/g, "")
    .replace(/\n/g, " ")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLen);
}

function cleanMoney(value) {
  const n = Number(value || 0)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0
}

async function queueDeliverySlipPrint({ restaurantId, delivery, assignedBy = "cloud" }) {
  if (!restaurantId || !delivery?.id || !delivery?.order_id) return null

  const [{ data: restaurant }, { data: order }, { data: items }] = await Promise.all([
    supabaseCloudAdmin.from("restaurants").select("name,address,phone,gst_number").eq("id", restaurantId).maybeSingle(),
    supabaseCloudAdmin.from("orders").select("id,source_type,source_label,customer_name,customer_phone,delivery_address,subtotal,discount_amount,tax_amount,delivery_charge,total_amount,payment_method,overall_note,created_at").eq("id", delivery.order_id).eq("restaurant_id", restaurantId).maybeSingle(),
    supabaseCloudAdmin.from("order_items").select("id,item_name,quantity,unit_price,line_total,cooking_request").eq("order_id", delivery.order_id).order("id"),
  ])

  if (!order) return null

  const itemIds = (items || []).map(item => item.id).filter(Boolean)
  const { data: modifiers } = itemIds.length
    ? await supabaseCloudAdmin.from("order_item_modifiers").select("order_item_id,modifier_name,price,quantity").in("order_item_id", itemIds)
    : { data: [] }
  const modifierMap = {}
  ;(modifiers || []).forEach(m => { (modifierMap[m.order_item_id] ||= []).push(m) })

  const lines = [
    clean(restaurant?.name || "ANAIRA", 80),
    "DELIVERY SLIP",
    `SLIP #${clean(delivery.slip_no || delivery.id, 40)}   ORDER #${String(order.id).slice(0, 8).toUpperCase()}`,
    `CUSTOMER: ${clean(delivery.customer_name || order.customer_name || "Customer", 100)}`,
    ...(delivery.phone || order.customer_phone ? [`PHONE: ${clean(delivery.phone || order.customer_phone, 40)}`] : []),
    ...(delivery.address || order.delivery_address ? [`ADDRESS: ${clean(delivery.address || order.delivery_address, 220)}`] : []),
    ...(delivery.zone ? [`ZONE: ${clean(delivery.zone, 80)}`] : []),
    `RIDER: ${clean(delivery.delivery_person_name || "Assigned Rider", 80)}`,
    ...(delivery.delivery_person_phone ? [`RIDER PHONE: ${clean(delivery.delivery_person_phone, 40)}`] : []),
    `PAYMENT: ${clean(delivery.payment_method || order.payment_method || "cash", 30).toUpperCase()}`,
    "--------------------------------",
    ...(items || []).flatMap(item => {
      const rows = [`${item.item_name || "Item"} x${item.quantity || 0}  ${money(item.line_total)}`]
      ;(modifierMap[item.id] || []).forEach(m => rows.push(`  + ${clean(m.modifier_name || "Modifier", 100)} x${m.quantity || 1}`))
      if (item.cooking_request) rows.push(`  Note: ${clean(item.cooking_request, 160)}`)
      return rows
    }),
    "--------------------------------",
    `Subtotal: ${money(order.subtotal)}`,
    ...(Number(order.discount_amount || 0) > 0 ? [`Discount: -${money(order.discount_amount)}`] : []),
    ...(Number(order.tax_amount || 0) > 0 ? [`GST: ${money(order.tax_amount)}`] : []),
    ...(Number(delivery.delivery_charge ?? order.delivery_charge ?? 0) > 0 ? [`Delivery: ${money(delivery.delivery_charge ?? order.delivery_charge)}`] : []),
    `TOTAL: ${money(order.total_amount ?? delivery.expected_amount)}`,
    ...(order.overall_note ? [`Note: ${clean(order.overall_note, 200)}`] : []),
    "--------------------------------",
    "COLLECT / DELIVER",
  ]

  const dedupeKey = `delivery-assignment:${delivery.id}:${delivery.assigned_at || "initial"}`
  const { data: job, error } = await supabaseCloudAdmin.from("print_jobs").insert({
    restaurant_id: restaurantId,
    job_type: "delivery_slip",
    reference_id: delivery.order_id,
    dedupe_key: dedupeKey,
    payload: {
      delivery_id: delivery.id,
      order_id: delivery.order_id,
      slip_no: delivery.slip_no || null,
      rider_id: delivery.rider_id || null,
      rider_name: delivery.delivery_person_name || delivery.rider_name || null,
      assigned_at: delivery.assigned_at || null,
      assigned_by: assignedBy,
      content: lines.join("\n"),
      title: `${restaurant?.name || "ANAIRA"} - DELIVERY SLIP`,
      footer: "DELIVERY COPY",
    },
    status: "queued",
    attempts: 0,
  }).select("id,status,created_at,payload").single()

  if (error) {
    if (error.code === "23505") {
      const { data: existing } = await supabaseCloudAdmin.from("print_jobs").select("id,status,created_at,payload").eq("restaurant_id", restaurantId).eq("dedupe_key", dedupeKey).maybeSingle()
      return existing || null
    }
    throw error
  }
  return job
}

async function addEvent({ restaurantId, deliveryId, status, note, userId }) {
  await supabaseCloudAdmin.from("delivery_events").insert([{
    restaurant_id: restaurantId,
    delivery_id: deliveryId,
    status,
    note: note || null,
    created_by: userId
  }])
}

export async function GET(req) {
  try {
    const user = await requireApiUser(req)
    const { restaurantId } = await resolveRestaurant(user.id)
    if (!restaurantId) return Response.json({ success:false, error:"No restaurant linked" }, { status:403 })

    try {
      await requireFeature(restaurantId, "delivery")
      await requireStaffPermission(user, restaurantId, "orders")
    } catch (featureError) {
      return Response.json({ success:false, error:featureError.message }, { status:403 })
    }

    const [restaurantRes, deliveryRes, riderRes, zoneRes] = await Promise.all([
      supabaseCloudAdmin.from("restaurants").select("id,name,address,phone,gst_enabled,gst_number").eq("id", restaurantId).maybeSingle(),
      supabaseCloudAdmin
        .from("restaurant_deliveries")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .order("created_at", { ascending:false })
        .limit(200),
      supabaseCloudAdmin
        .from("delivery_riders")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .order("name"),
      supabaseCloudAdmin
        .from("delivery_zones")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .order("name")
    ])

    // Delivery slips are customer-facing documents. Enrich every delivery from
    // the same Cloud order source so the slip can show the exact ordered items,
    // applied offer/discount, delivery charge, tax and final total.
    const deliveries = deliveryRes.data || []
    const orderIds = [...new Set(deliveries.map(d => d.order_id).filter(Boolean))]
    let orderMap = {}
    let itemMap = {}
    let offerMap = {}
    const enrichmentErrors = []

    if (orderIds.length) {
      const [ordersRes, itemsRes] = await Promise.all([
        supabaseCloudAdmin
          .from("orders")
          .select("id,subtotal,discount_amount,tax_amount,total_amount,delivery_charge,offer_id,payment_method,overall_note")
          .eq("restaurant_id", restaurantId)
          .in("id", orderIds),
        supabaseCloudAdmin
          .from("order_items")
          .select("id,order_id,item_name,quantity,unit_price,line_total,cooking_request")
          .in("order_id", orderIds)
          .order("id")
      ])
      const orders = ordersRes.data || []
      const items = itemsRes.data || []
      if (ordersRes.error) enrichmentErrors.push(`orders: ${ordersRes.error.message}`)
      if (itemsRes.error) enrichmentErrors.push(`order_items: ${itemsRes.error.message}`)

      ;(orders || []).forEach(order => { orderMap[order.id] = order })
      ;(items || []).forEach(item => {
        ;(itemMap[item.order_id] ||= []).push({ ...item, modifiers: [] })
      })

      // Include all item modifiers/add-ons on the customer-facing delivery bill.
      const itemIds = (items || []).map(item => item.id).filter(Boolean)
      let modifierError = null
      if (itemIds.length) {
        const { data: modifiers, error: modifiersError } = await supabaseCloudAdmin
          .from("order_item_modifiers")
          .select("order_item_id,modifier_name,price,quantity")
          .in("order_item_id", itemIds)
        modifierError = modifiersError || null
        const modifierMap = {}
        ;(modifiers || []).forEach(modifier => {
          ;(modifierMap[modifier.order_item_id] ||= []).push(modifier)
        })
        Object.keys(itemMap).forEach(orderId => {
          itemMap[orderId] = itemMap[orderId].map(item => ({
            ...item,
            modifiers: modifierMap[item.id] || []
          }))
        })
      }

      const offerIds = [...new Set((orders || []).map(o => o.offer_id).filter(Boolean))]
      let offerError = null
      if (offerIds.length) {
        const { data: offers, error: offersError } = await supabaseCloudAdmin
          .from("offers")
          .select("id,title,discount,discount_type")
          .in("id", offerIds)
          .eq("restaurant_id", restaurantId)
        offerError = offersError || null
        ;(offers || []).forEach(offer => { offerMap[offer.id] = offer })
      }
      if (modifierError) enrichmentErrors.push(`order_item_modifiers: ${modifierError.message}`)
      if (offerError) enrichmentErrors.push(`offers: ${offerError.message}`)
    }

    const enrichedDeliveries = deliveries.map(delivery => {
      const order = orderMap[delivery.order_id] || null
      const items = itemMap[delivery.order_id] || []
      const offer = order?.offer_id ? offerMap[order.offer_id] || null : null
      const deliveryCharge = cleanMoney(
        delivery.delivery_charge ?? order?.delivery_charge ?? 0
      )
      const itemSubtotal = items.reduce((sum, item) => {
        const line = Number.isFinite(Number(item?.line_total))
          ? Number(item.line_total)
          : Number(item?.quantity || 0) * Number(item?.unit_price || 0)
        return sum + (Number.isFinite(line) ? line : 0)
      }, 0)
      const subtotal = cleanMoney(order?.subtotal ?? itemSubtotal)
      const discount = cleanMoney(order?.discount_amount ?? 0)
      const tax = cleanMoney(order?.tax_amount ?? 0)
      // Customer-facing delivery bill total: item subtotal minus applied offer
      // discount, plus tax and delivery charge. Use the stored order total only
      // when the order has no bill components available.
      const calculatedTotal = cleanMoney(subtotal - discount + tax + deliveryCharge)
      const finalTotal = (order && (order.subtotal != null || items.length))
        ? calculatedTotal
        : cleanMoney(order?.total_amount ?? delivery.expected_amount)
      return {
        ...delivery,
        // Keep the delivery record's expected amount synchronized with the
        // customer-facing bill amount used for settlement.
        expected_amount: finalTotal,
        collection_expected: finalTotal,
        slip_items: items,
        slip_order: order,
        slip_offer: offer,
        slip_subtotal: subtotal,
        slip_discount: discount,
        slip_tax: tax,
        slip_delivery_charge: deliveryCharge,
        slip_total: finalTotal,
      }
    })

    return Response.json({
      success:true,
      restaurant_id:restaurantId,
      restaurant:restaurantRes.data || null,
      deliveries:enrichedDeliveries,
      riders:riderRes.data || [],
      zones:zoneRes.data || [],
      errors:{
        deliveries:deliveryRes.error?.message || null,
        riders:riderRes.error?.message || null,
        zones:zoneRes.error?.message || null,
        enrichment: enrichmentErrors.length ? enrichmentErrors.join(" | ") : null
      }
    })
  } catch (error) {
    return Response.json({ success:false, error:error?.message || "Delivery load failed" }, { status:401 })
  }
}

export async function POST(req) {
  try {
    const user = await requireApiUser(req)
    const { restaurantId } = await resolveRestaurant(user.id)
    if (!restaurantId) return Response.json({ success:false, error:"No restaurant linked" }, { status:403 })

    try {
      await requireFeature(restaurantId, "delivery")
    } catch (featureError) {
      return Response.json({ success:false, error:featureError.message }, { status:403 })
    }

    const body = await req.json()
    const action = String(body?.action || "").trim().toLowerCase()

    if (action === "complete") {
      const deliveryId = String(body?.delivery_id || "").trim()
      if (!deliveryId) {
        return Response.json({ success:false, error:"Delivery is required" }, { status:400 })
      }

      const { data: delivery, error: deliveryError } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .select("*")
        .eq("id", deliveryId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle()

      if (deliveryError || !delivery) {
        return Response.json({ success:false, error:deliveryError?.message || "Delivery not found" }, { status:404 })
      }

      if (!delivery.order_id) {
        return Response.json({ success:false, error:"Delivery order is missing" }, { status:400 })
      }

      if (delivery.settlement_status !== "settled") {
        return Response.json({ success:false, error:"Settle the delivery payment before marking the order done." }, { status:400 })
      }

      // One idempotent operation for Delivery -> Kitchen -> Billing. If the
      // kitchen order is already done, do not create a second transition.
      const { data: order, error: orderError } = await supabaseCloudAdmin
        .from("orders")
        .select("id,status,payment_status,total_amount,paid_amount")
        .eq("id", delivery.order_id)
        .eq("restaurant_id", restaurantId)
        .maybeSingle()

      if (orderError || !order) {
        return Response.json({ success:false, error:orderError?.message || "Order not found" }, { status:404 })
      }

      let updatedOrder = order
      // Delivery Mark Done is the explicit gate into Billing. Payment settlement
      // can leave the order status as `paid` (via payment-ledger/runtime logic),
      // so every non-done order must be transitioned to the canonical `done`
      // state here. Otherwise Billing filters it out and Finalize never appears.
      if (String(order.status || "").toLowerCase() !== "done") {
        const { data: statusResult, error: statusError } = await supabaseCloudAdmin.rpc("stage3_update_order_status", {
          p_actor_id: user.id,
          p_order_id: delivery.order_id,
          p_status: "done",
          p_reason: "Delivery marked done after settlement"
        })
        if (statusError) {
          return Response.json({ success:false, error:statusError.message || "Unable to complete kitchen order" }, { status:400 })
        }
        updatedOrder = { ...order, status: statusResult?.status || "done" }
      }

      const { data: updatedDelivery, error: updateError } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .update({
          status: delivery.status === "cancelled" ? "cancelled" : "delivered",
          updated_at: new Date().toISOString()
        })
        .eq("id", deliveryId)
        .eq("restaurant_id", restaurantId)
        .select("*")
        .single()

      if (updateError) {
        return Response.json({ success:false, error:updateError.message || "Unable to update delivery" }, { status:400 })
      }

      await addEvent({
        restaurantId,
        deliveryId,
        status: "completed",
        note: "Delivery completed and kitchen order marked done.",
        userId: user.id
      })

      return Response.json({ success:true, delivery:updatedDelivery, order:updatedOrder, idempotent: String(order.status || "").toLowerCase() === "done" })
    }

    if (action === "create") {
      const orderId = String(body?.order_id || "").trim()
      if (!orderId) return Response.json({ success:false,error:"Order is required" },{status:400})

      const { data: order } = await supabaseCloudAdmin
        .from("orders")
        .select("id,restaurant_id,total_amount,order_mode,customer_id,customer_name,customer_phone,delivery_address,delivery_charge,payment_method")
        .eq("id",orderId)
        .eq("restaurant_id",restaurantId)
        .maybeSingle()

      if (!order) return Response.json({ success:false,error:"Order not found" },{status:404})

      // Delivery creation is idempotent: the Order page creates the delivery
      // slip immediately after the order is created. If the request is retried
      // (refresh, double-click, network retry, etc.), reuse that same Cloud
      // delivery row and slip number instead of generating a second slip.
      const { data: existingDelivery, error: existingDeliveryError } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .eq("order_id", orderId)
        .order("created_at", { ascending:false })
        .limit(1)
        .maybeSingle()

      if (existingDeliveryError) {
        return Response.json({ success:false, error:existingDeliveryError.message || "Unable to check existing delivery" }, { status:400 })
      }

      if (existingDelivery) {
        return Response.json({ success:true, delivery:existingDelivery, idempotent:true })
      }

      const { data: slip, error: slipError } = await supabaseCloudAdmin.rpc("next_delivery_slip_no", { p_restaurant_id:restaurantId })
      if (slipError) return Response.json({ success:false,error:slipError.message },{status:400})

      const row = {
        restaurant_id: restaurantId,
        order_id: orderId,
        slip_no: slip,
        order_mode: String(body?.order_mode || order.order_mode || "delivery"),
        customer_name: String(body?.customer_name || order.customer_name || "Walk-in Customer").trim(),
        phone: String(body?.phone || order.customer_phone || "").trim() || null,
        address: String(body?.address || order.delivery_address || "").trim() || null,
        zone: String(body?.zone || "").trim() || null,
        delivery_charge: cleanMoney(body?.delivery_charge ?? order.delivery_charge),
        rider_id: body?.delivery_person_type === "owner" ? null : (body?.rider_id || null),
        rider_name: body?.delivery_person_type === "owner" ? null : (String(body?.rider_name || "").trim() || null),
        rider_phone: body?.delivery_person_type === "owner" ? null : (String(body?.rider_phone || "").trim() || null),
        delivery_person_type: body?.delivery_person_type === "owner" ? "owner" : "rider",
        delivery_person_name:
          body?.delivery_person_type === "owner"
            ? (String(body?.delivery_person_name || "Restaurant Owner").trim() || "Restaurant Owner")
            : (String(body?.rider_name || "").trim() || null),
        delivery_person_phone:
          body?.delivery_person_type === "owner"
            ? (String(body?.delivery_person_phone || "").trim() || null)
            : (String(body?.rider_phone || "").trim() || null),
        expected_amount: cleanMoney(order.total_amount),
        collection_expected: cleanMoney(order.total_amount),
        payment_method: String(body?.payment_method || order.payment_method || "cash").toLowerCase(),
        payment_status: "pending",
        settlement_status: "pending",
        collection_status:
          [ "cash", "cod" ].includes(String(body?.payment_method || "cash").toLowerCase())
            ? "pending_collection"
            : "not_required",
        status:
          body?.delivery_person_type === "owner" || body?.rider_id
            ? "assigned"
            : "pending",
        assigned_at:
          body?.delivery_person_type === "owner" || body?.rider_id
            ? new Date().toISOString()
            : null,
        customer_notes: String(body?.customer_notes || "").trim() || null
      }

      const { data: delivery, error } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .insert([row])
        .select("*")
        .single()

      if (error) return Response.json({ success:false,error:error.message },{status:400})
      await addEvent({ restaurantId, deliveryId:delivery.id, status:row.status, note:"Delivery slip created", userId:user.id })
      return Response.json({ success:true, delivery })
    }

    if (action === "rider_create" || action === "rider_update" || action === "rider_delete") {
      const riderId = String(body?.rider_id || "").trim()

      if (action === "rider_delete") {
        if (!riderId) return Response.json({ success:false, error:"Rider is required" }, { status:400 })
        const { data: existing, error: findError } = await supabaseCloudAdmin
          .from("delivery_riders").select("id,name").eq("id", riderId).eq("restaurant_id", restaurantId).maybeSingle()
        if (findError) return Response.json({ success:false, error:findError.message }, { status:400 })
        if (!existing) return Response.json({ success:false, error:"Rider not found" }, { status:404 })
        const { error } = await supabaseCloudAdmin.from("delivery_riders").delete().eq("id", riderId).eq("restaurant_id", restaurantId)
        if (error) return Response.json({ success:false, error:error.message }, { status:400 })
        return Response.json({ success:true })
      }

      const name = String(body?.name || "").trim()
      const phone = String(body?.phone || "").trim() || null
      const vehicle = String(body?.vehicle || "").trim() || null
      const active = body?.active !== false
      if (!name) return Response.json({ success:false, error:"Rider name is required" }, { status:400 })

      if (action === "rider_update") {
        if (!riderId) return Response.json({ success:false, error:"Rider is required" }, { status:400 })
        const { data: rider, error } = await supabaseCloudAdmin.from("delivery_riders")
          .update({ name, phone, vehicle, active }).eq("id", riderId).eq("restaurant_id", restaurantId).select("*").single()
        if (error) return Response.json({ success:false, error:error.message }, { status:400 })
        return Response.json({ success:true, rider })
      }

      const { data: duplicate } = await supabaseCloudAdmin.from("delivery_riders")
        .select("id").eq("restaurant_id", restaurantId).ilike("name", name).eq("active", true).limit(1)
      if (duplicate?.length) return Response.json({ success:false, error:"An active rider with this name already exists." }, { status:409 })

      const { data: rider, error } = await supabaseCloudAdmin.from("delivery_riders")
        .insert([{ restaurant_id:restaurantId, name, phone, vehicle, active }]).select("*").single()
      if (error) return Response.json({ success:false, error:error.message }, { status:400 })
      return Response.json({ success:true, rider })
    }

    if (action === "zone_create" || action === "zone_update" || action === "zone_delete") {
      const zoneId = String(body?.zone_id || "").trim()

      if (action === "zone_delete") {
        if (!zoneId) {
          return Response.json(
            { success: false, error: "Delivery zone is required" },
            { status: 400 }
          )
        }

        const { data: existing, error: findError } = await supabaseCloudAdmin
          .from("delivery_zones")
          .select("id,name")
          .eq("id", zoneId)
          .eq("restaurant_id", restaurantId)
          .maybeSingle()

        if (findError) {
          return Response.json(
            { success: false, error: findError.message },
            { status: 400 }
          )
        }

        if (!existing) {
          return Response.json(
            { success: false, error: "Delivery zone not found" },
            { status: 404 }
          )
        }

        const { error } = await supabaseCloudAdmin
          .from("delivery_zones")
          .delete()
          .eq("id", zoneId)
          .eq("restaurant_id", restaurantId)

        if (error) {
          return Response.json(
            { success: false, error: error.message },
            { status: 400 }
          )
        }

        return Response.json({ success: true })
      }

      const name = String(body?.name || "").trim()
      const charge = cleanMoney(body?.charge)
      const minOrder = cleanMoney(body?.min_order)
      const active = body?.active !== false

      if (!name) {
        return Response.json(
          { success: false, error: "Zone name is required" },
          { status: 400 }
        )
      }

      if (action === "zone_update") {
        if (!zoneId) {
          return Response.json(
            { success: false, error: "Delivery zone is required" },
            { status: 400 }
          )
        }

        const { data: duplicate } = await supabaseCloudAdmin
          .from("delivery_zones")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .ilike("name", name)
          .neq("id", zoneId)
          .limit(1)

        if (duplicate?.length) {
          return Response.json(
            { success: false, error: "A delivery zone with this name already exists." },
            { status: 409 }
          )
        }

        const { data: zone, error } = await supabaseCloudAdmin
          .from("delivery_zones")
          .update({
            name,
            charge,
            min_order: minOrder,
            active,
          })
          .eq("id", zoneId)
          .eq("restaurant_id", restaurantId)
          .select("*")
          .single()

        if (error) {
          return Response.json(
            { success: false, error: error.message },
            { status: 400 }
          )
        }

        return Response.json({ success: true, zone })
      }

      const { data: duplicate } = await supabaseCloudAdmin
        .from("delivery_zones")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .ilike("name", name)
        .limit(1)

      if (duplicate?.length) {
        return Response.json(
          { success: false, error: "A delivery zone with this name already exists." },
          { status: 409 }
        )
      }

      const { data: zone, error } = await supabaseCloudAdmin
        .from("delivery_zones")
        .insert([{
          restaurant_id: restaurantId,
          name,
          charge,
          min_order: minOrder,
          active,
        }])
        .select("*")
        .single()

      if (error) {
        return Response.json(
          { success: false, error: error.message },
          { status: 400 }
        )
      }

      return Response.json({ success: true, zone })
    }

    const deliveryId = String(body?.delivery_id || "").trim()
    if (!deliveryId) return Response.json({ success:false,error:"Delivery is required" },{status:400})

    const { data: delivery } = await supabaseCloudAdmin
      .from("restaurant_deliveries")
      .select("*")
      .eq("id",deliveryId)
      .eq("restaurant_id",restaurantId)
      .maybeSingle()

    if (!delivery) return Response.json({ success:false,error:"Delivery not found" },{status:404})

    if (action === "assign") {
      const personType = String(body?.delivery_person_type || "rider").toLowerCase()
      if (!["rider", "owner"].includes(personType)) {
        return Response.json({ success:false, error:"Delivery person must be rider or owner" }, { status:400 })
      }

      let rider = null
      if (personType === "rider") {
        const riderId = body?.rider_id || null
        if (riderId) {
          const { data } = await supabaseCloudAdmin
            .from("delivery_riders")
            .select("id,name,phone")
            .eq("id", riderId)
            .eq("restaurant_id", restaurantId)
            .maybeSingle()
          rider = data
          if (!rider) {
            return Response.json({ success:false,error:"Rider not found" },{status:404})
          }
        } else {
          return Response.json({ success:false,error:"Select a rider" },{status:400})
        }
      }

      const ownerName = String(body?.delivery_person_name || "Restaurant Owner").trim() || "Restaurant Owner"
      const ownerPhone = String(body?.delivery_person_phone || "").trim() || null

      const patch = {
        rider_id: personType === "rider" ? rider.id : null,
        rider_name: personType === "rider" ? rider.name : null,
        rider_phone: personType === "rider" ? rider.phone : null,
        delivery_person_type: personType,
        delivery_person_name: personType === "rider" ? rider.name : ownerName,
        delivery_person_phone: personType === "rider" ? rider.phone : ownerPhone,
        status: "assigned",
        assigned_at: new Date().toISOString()
      }

      const { data: updated,error } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .update(patch)
        .eq("id",deliveryId)
        .eq("restaurant_id",restaurantId)
        .select("*")
        .single()

      if (error) return Response.json({success:false,error:error.message},{status:400})

      await addEvent({
        restaurantId,
        deliveryId,
        status:"assigned",
        note: personType === "owner"
          ? `Delivery assigned to restaurant owner ${ownerName}`
          : `Assigned to ${rider.name}`,
        userId:user.id
      })

      let printJob = null
      try {
        // Automatic delivery-slip trigger: assignment creates a durable
        // Supabase print job. The connected Anaira Android printer agent
        // claims it and prints it over BLE; localhost/3211 is not required.
        printJob = await queueDeliverySlipPrint({ restaurantId, delivery: updated, assignedBy: user.id })
      } catch (printError) {
        console.error("DELIVERY SLIP CLOUD PRINT:", printError?.message || printError)
      }

      return Response.json({success:true,delivery:updated,print_job:printJob,delivery_slip_queued:!!printJob})
    }

    if (action === "print_slip") {
      // Manual/persistent Order Page print option. Reuse the existing cloud job
      // for this delivery; create it if an older delivery has no print job yet.
      const existingJob = await supabaseCloudAdmin
        .from("print_jobs")
        .select("id,status,created_at,payload")
        .eq("restaurant_id", restaurantId)
        .eq("reference_id", delivery.order_id)
        .eq("job_type", "delivery_slip")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      if (existingJob.error) return Response.json({ success:false, error:existingJob.error.message }, { status:400 })
      let printJob = existingJob.data || null
      if (!printJob) {
        try { printJob = await queueDeliverySlipPrint({ restaurantId, delivery, assignedBy: user.id }) }
        catch (e) { return Response.json({ success:false, error:e?.message || "Unable to create delivery slip print job" }, { status:400 }) }
      }
      return Response.json({ success:true, print_job:printJob, delivery })
    }

    if (action === "status") {
      const next = String(body?.status || "").trim().toLowerCase()
      const allowed = ["pending","assigned","out_for_delivery","delivered","ready_for_pickup","picked_up","cancelled"]
      if (!allowed.includes(next)) return Response.json({success:false,error:"Invalid delivery status"},{status:400})

      const now = new Date().toISOString()
      const isCod = ["cash","cod"].includes(String(delivery.payment_method || "cash").toLowerCase())
      const patch = { status:next, updated_at:now }

      if (next === "out_for_delivery") {
        patch.out_for_delivery_at = now
      }

      if (next === "delivered" || next === "picked_up") {
        patch.delivered_at = now
        patch.collection_status = isCod
          ? "pending_settlement"
          : "not_required"
      }

      if (next === "cancelled") {
        patch.collection_status = "not_required"
      }

      const { data: updated,error } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .update(patch)
        .eq("id",deliveryId)
        .eq("restaurant_id",restaurantId)
        .select("*")
        .single()

      if (error) return Response.json({success:false,error:error.message},{status:400})

      /*
       * Kitchen owns the restaurant order status for delivery orders.
       *
       * Flow:
       *   Kitchen Preparing -> Delivery workflow
       *   Delivery status -> assigned/out_for_delivery/delivered/settled
       *   Final Delivery Mark Done -> /api/kitchen/order-status -> done
       *
       * Do NOT overwrite orders.status while the rider workflow advances.
       * Otherwise "Delivered" would make the KDS order appear as a new
       * terminal/live transition and force a second Mark Done.
       *
       * Cancellation remains an explicit order-level cancellation.
       */
      if (delivery.order_id && next === "cancelled") {
        await supabaseCloudAdmin
          .from("orders")
          .update({ status: "cancelled" })
          .eq("id", delivery.order_id)
          .eq("restaurant_id", restaurantId)
      }

      await addEvent({
        restaurantId,
        deliveryId,
        status:next,
        note: isCod && ["delivered","picked_up"].includes(next)
          ? "Delivered. COD collection is pending settlement."
          : body?.note || null,
        userId:user.id
      })

      return Response.json({success:true,delivery:updated})
    }

    if (action === "settle") {
      if (delivery.settlement_status === "settled") {
        return Response.json({success:false,error:"Delivery is already settled"},{status:400})
      }

      if (!["delivered","picked_up"].includes(String(delivery.status || "").toLowerCase())) {
        return Response.json({
          success:false,
          error:"Delivery must be marked delivered before payment can be settled."
        },{status:400})
      }

      const isCod = ["cash","cod"].includes(String(delivery.payment_method || "cash").toLowerCase())
      const expected = cleanMoney(delivery.collection_expected ?? delivery.expected_amount)

      if (!isCod) {
        const { data: updated,error } = await supabaseCloudAdmin
          .from("restaurant_deliveries")
          .update({
            settlement_status:"settled",
            collection_status:"not_required",
            settled_at:new Date().toISOString(),
            settled_by:user.id,
            collection_received_by:user.id,
            collection_received_at:new Date().toISOString(),
            settlement_method:String(delivery.payment_method || "online").toLowerCase(),
            collection_notes:String(body?.collection_notes || "").trim() || null,
            status:delivery.status
          })
          .eq("id",deliveryId)
          .eq("restaurant_id",restaurantId)
          .select("*")
          .single()

        if (error) return Response.json({success:false,error:error.message},{status:400})

        await addEvent({
          restaurantId,
          deliveryId,
          status:"settled",
          note:"Prepaid delivery marked settled. No cash collection required.",
          userId:user.id
        })

        return Response.json({success:true,delivery:updated,difference:0})
      }

      const cash = cleanMoney(body?.cash_collected)
      const upi = cleanMoney(body?.upi_collected)
      const card = cleanMoney(body?.card_collected)
      const totalCollected = Math.round((cash + upi + card) * 100) / 100
      const difference = Math.round((totalCollected - expected) * 100) / 100

      if (totalCollected <= 0 && expected > 0) {
        return Response.json({
          success:false,
          error:`Enter the amount actually collected. Expected ${money(expected)}.`
        },{status:400})
      }

      const primaryMethod =
        cash > 0 && upi === 0 && card === 0
          ? "cash"
          : upi > 0 && cash === 0 && card === 0
            ? "upi"
            : card > 0 && cash === 0 && upi === 0
              ? "card"
              : "other"

      if (delivery.order_id && totalCollected > 0) {
        const { data: existingPayments } = await supabaseCloudAdmin
          .from("order_payments")
          .select("id,amount,payment_method,status")
          .eq("order_id",delivery.order_id)
          .eq("restaurant_id",restaurantId)
          .eq("status","paid")

        const alreadyPaid = (existingPayments || [])
          .reduce((sum,row)=>sum+Number(row.amount||0),0)

        let remaining = Math.max(0, expected - alreadyPaid)
        const methods = [["cash",cash],["upi",upi],["card",card]]

        for (const [method,amount] of methods) {
          const available = Number(amount || 0)
          const n = Math.min(available, remaining)
          if (n <= 0) continue

          await supabaseCloudAdmin
            .from("order_payments")
            .insert([{
              restaurant_id:restaurantId,
              order_id:delivery.order_id,
              payment_method:method,
              amount:n,
              status:"paid",
              paid_at:new Date().toISOString(),
              created_by:user.id,
              notes:`Delivery settlement ${delivery.slip_no || delivery.id}`
            }])

          remaining = Math.max(0, remaining - n)
        }

        // Delivery settlement records payment only in order_payments.
        // Invoice generation remains a Billing Finalize responsibility.
      }

      const resultStatus =
        difference === 0 ? "settled" : difference < 0 ? "short" : "over"

      const { data: updated,error } = await supabaseCloudAdmin
        .from("restaurant_deliveries")
        .update({
          cash_collected:cash,
          upi_collected:upi,
          card_collected:card,
          collection_received:totalCollected,
          collection_difference:difference,
          payment_status:
            totalCollected >= expected && expected > 0
              ? "paid"
              : totalCollected > 0
                ? "partial"
                : "pending",
          collection_status:"settled",
          settlement_status:"settled",
          settlement_difference:difference,
          settlement_method:primaryMethod,
          collection_received_by:user.id,
          collection_received_at:new Date().toISOString(),
          collection_notes:String(body?.collection_notes || "").trim() || null,
          settled_at:new Date().toISOString(),
          settled_by:user.id,
          status:delivery.status === "cancelled" ? "cancelled" : "delivered"
        })
        .eq("id",deliveryId)
        .eq("restaurant_id",restaurantId)
        .select("*")
        .single()

      if (error) return Response.json({success:false,error:error.message},{status:400})

      await addEvent({
        restaurantId,
        deliveryId,
        status:"settled",
        note:`${resultStatus.toUpperCase()}: collected ₹${totalCollected.toLocaleString("en-IN")} | expected ₹${expected.toLocaleString("en-IN")} | difference ₹${difference.toLocaleString("en-IN")}`,
        userId:user.id
      })

      return Response.json({
        success:true,
        delivery:updated,
        difference,
        settlement_result:resultStatus
      })
    }

    return Response.json({success:false,error:"Unknown delivery action"},{status:400})
  } catch (error) {
    console.error("DELIVERY API ERROR",error)
    const message = error?.message || "Delivery operation failed"
    const status = /permission required|access denied|not authorized/i.test(message) ? 403 : /authentication|session|token/i.test(message) ? 401 : 400
    return Response.json({success:false,error:message},{status})
  }
}
