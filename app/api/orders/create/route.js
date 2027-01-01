import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { printOrderSlip } from "@/lib/orderSlipPrinter"
import { getWhatsAppConfig, normalizeWhatsAppNumber, sendWhatsAppMessage } from "@/lib/whatsappServer"
import crypto from "crypto"
import { rateLimit, rateLimitResponse, rejectOversizedRequest } from "@/lib/publicRateLimit"
import { after } from "next/server"

export const runtime = "nodejs"

function cleanText(value, max) {
  if (typeof value !== "string") return null
  const text = value.trim()
  return text ? text.slice(0, max) : null
}

function normalizeItems(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 50) {
    throw new Error("Invalid order items")
  }

  return items.map((item, index) => {
    const itemId = cleanText(item?.item_id, 80)
    const quantity = Number(item?.quantity)

    if (!itemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new Error(`Invalid item at position ${index + 1}`)
    }

    return {
      item_id: itemId,
      variant_id: cleanText(item?.variant_id, 80),
      quantity,
      cooking_request: cleanText(item?.cooking_request, 500),
      selected_modifiers: (() => {
        const rows = Array.isArray(item?.selected_modifiers) ? item.selected_modifiers : []
        if (rows.length > 40) throw new Error("Too many modifiers selected")
        const ids = rows.map(row => cleanText(row?.id, 80))
        if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error("Invalid or duplicate modifier selection")
        return rows.map((row, modifierIndex) => {
          const modifierId = cleanText(row?.id, 80)
          const modifierQuantity = Number(row?.quantity ?? 1)
          if (!modifierId || !Number.isInteger(modifierQuantity) || modifierQuantity < 1 || modifierQuantity > 20) throw new Error("Invalid modifier quantity at item " + (index + 1) + ", modifier " + (modifierIndex + 1))
          return { id: modifierId, quantity: modifierQuantity }
        })
      })(),
      combo_selection: Array.isArray(item?.combo_selection) ? item.combo_selection.slice(0, 20).map(row => ({
        item_id: cleanText(row?.item_id, 80),
        variant_id: cleanText(row?.variant_id, 80),
        variant_name: cleanText(row?.variant_name, 120)
      })).filter(row => row.item_id) : []
    }
  })
}

export async function POST(req) {
  const oversized = rejectOversizedRequest(req)
  if (oversized) return oversized
  const limit = rateLimit(req, "public-order", 20)
  if (!limit.ok) return rateLimitResponse(limit)

  try {
    const body = await req.json()

    const slug = cleanText(body?.slug, 120)
    const type = cleanText(body?.source_type, 20)?.toLowerCase()
    const sourceId = cleanText(body?.source_id, 80)
    const overallNote = cleanText(body?.overall_note, 1000)
    const customerName = cleanText(body?.customer_name, 80)
    const customerPhone = normalizeWhatsAppNumber(body?.customer_phone)
    const offerId = cleanText(body?.offer_id, 80)
    const clientRequestId = cleanText(body?.client_request_id, 100)
    const qrSessionToken = cleanText(body?.qr_session_token, 180)
    const items = normalizeItems(body?.items)

    if (!slug || !sourceId || !["table", "room", "website"].includes(type)) {
      return Response.json(
        { success: false, error: "Invalid QR order data" },
        { status: 400 }
      )
    }

    // Validate any supplied QR token before creating an order. An invalid or
    // expired token must never fall through to the legacy sessionless retry path.
    let qrSession = null
    if (type !== "website" && qrSessionToken) {
      const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
        .from("restaurants")
        .select("id")
        .eq("slug", slug)
        .maybeSingle()
      if (restaurantError) throw restaurantError
      if (!restaurant?.id) {
        return Response.json({ success: false, error: "Restaurant not found" }, { status: 404 })
      }

      const tokenHash = crypto.createHash("sha256").update(qrSessionToken).digest("hex")
      const { data: session, error: sessionError } = await supabaseCloudAdmin
        .from("qr_guest_sessions")
        .select("id,restaurant_id,source_type,source_id,expires_at")
        .eq("token_hash", tokenHash)
        .eq("restaurant_id", restaurant.id)
        .eq("source_type", type)
        .eq("source_id", sourceId)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle()
      if (sessionError) throw sessionError
      if (!session) {
        return Response.json({ success: false, error: "QR session is invalid or expired. Please scan again." }, { status: 403 })
      }
      qrSession = session
    }

    // Resolve the public slug first so an idempotency key can never be used
    // to retrieve an order belonging to another restaurant or QR source.
    if (clientRequestId && type !== "website") {
      const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
        .from("restaurants")
        .select("id")
        .eq("slug", slug)
        .maybeSingle()

      if (restaurantError) throw restaurantError
      if (!restaurant?.id) {
        return Response.json({ success: false, error: "Restaurant not found" }, { status: 404 })
      }

      const sessionId = qrSession?.id || null

      let existingQuery = supabaseCloudAdmin
        .from("orders")
        .select("id,restaurant_id,total_amount,paid_amount,payment_status,status,invoice_no,source_label")
        .eq("restaurant_id", restaurant.id)
        .eq("source_type", type)
        .eq("source_id", sourceId)
        .eq("qr_client_request_id", clientRequestId)

      // Session-bound retries must prove possession of the same unexpired
      // guest token. Legacy orders without a session remain retryable only
      // when the stored order is also unbound.
      existingQuery = sessionId
        ? existingQuery.eq("qr_session_id", sessionId)
        : existingQuery.is("qr_session_id", null)

      const { data: existingOrder, error: existingError } = await existingQuery.maybeSingle()
      if (existingError) throw existingError
      if (existingOrder) {
        return Response.json({ success: true, order: { order_id: existingOrder.id, restaurant_id: existingOrder.restaurant_id, total_amount: existingOrder.total_amount, paid_amount: existingOrder.paid_amount, payment_status: existingOrder.payment_status, status: existingOrder.status, invoice_no: existingOrder.invoice_no, source_label: existingOrder.source_label }, idempotent: true })
      }
    }

    // The database RPC performs the authoritative restaurant/source/menu
    // validation and calculates prices from menu_items. The client never
    // supplies price, restaurant_id, or source_label.
    const rpcName = type === "website"
      ? "create_public_website_order"
      : "create_public_qr_order"

    const { data: orderResult, error: orderError } =
      await supabaseCloudAdmin.rpc(rpcName, {
        p_slug: slug,
        p_type: type,
        p_source_id: sourceId,
        p_items: items,
        p_overall_note: overallNote,
        p_offer_id: offerId
      })

    if (orderError) {
      console.error("QR ORDER ERROR:", orderError)

      return Response.json(
        {
          success: false,
          error: "Order could not be created. Please try again."
        },
        { status: 400 }
      )
    }

    const orderId = orderResult?.order_id

    // Read the authoritative order number after the database order insert.
    // The BEFORE INSERT order-number trigger assigns a restaurant-scoped
    // sequential number, while the RPC remains responsible for pricing and
    // restaurant/menu validation.
    let createdOrder = null
    if (orderId) {
      const { data: row } = await supabaseCloudAdmin
        .from("orders")
        .select("id,restaurant_id,order_number,total_amount,paid_amount,payment_status,status,invoice_no,source_label,customer_name,customer_phone")
        .eq("id", orderId)
        .maybeSingle()
      createdOrder = row || null
    }

    // Bind the order to the guest QR session so the customer can securely
    // track, reorder and pay without creating an account.
    if (orderId && qrSession && type !== "website") {
      const { error: sessionTouchError } = await supabaseCloudAdmin
        .from("qr_guest_sessions")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("id", qrSession.id)
        .eq("restaurant_id", orderResult?.restaurant_id)
      if (sessionTouchError) throw sessionTouchError

      const { error: orderBindError } = await supabaseCloudAdmin
        .from("orders")
        .update({ qr_session_id: qrSession.id, ...(clientRequestId ? { qr_client_request_id: clientRequestId } : {}) })
        .eq("id", orderId)
        .eq("restaurant_id", orderResult?.restaurant_id)
      if (orderBindError) throw orderBindError
    } else if (orderId && clientRequestId && type !== "website") {
      await supabaseCloudAdmin.from("orders").update({ qr_client_request_id: clientRequestId }).eq("id", orderId).eq("restaurant_id", orderResult.restaurant_id)
    }

    // Customer identity belongs to the QR order itself, not to the optional
    // WhatsApp plugin. Persist it whenever the guest supplies it.
    if (orderId && body?.reception_qr === true && type === "website") {
      await supabaseCloudAdmin.from("orders").update({ source_label: "Reception / Walk-in QR" }).eq("id", orderId).eq("restaurant_id", orderResult?.restaurant_id)
    }

    if (orderId && (customerName || customerPhone)) {
      const { error: customerUpdateError } = await supabaseCloudAdmin
        .from("orders")
        .update({ ...(customerName ? { customer_name: customerName } : {}), ...(customerPhone ? { customer_phone: customerPhone } : {}) })
        .eq("id", orderId).eq("restaurant_id", orderResult?.restaurant_id)
      if (customerUpdateError) console.error("ORDER CUSTOMER UPDATE:", customerUpdateError)
    }

    if (orderId && (body?.marketing_campaign_id || body?.marketing_source || body?.marketing_medium || body?.marketing_content)) {
      await supabaseCloudAdmin.from("orders").update({
        marketing_source: cleanText(body?.marketing_source, 80) || null,
        marketing_campaign: cleanText(body?.marketing_campaign_id || body?.marketing_campaign, 160) || null,
        marketing_medium: cleanText(body?.marketing_medium, 80) || null,
        marketing_content: cleanText(body?.marketing_content, 160) || null
      }).eq("id", orderId).eq("restaurant_id", orderResult?.restaurant_id)
    }
    let print = { attempted: false, printed: false, reason: "no_order" }
    if (orderId && orderResult?.restaurant_id) {
      // Printing is best-effort and must not delay the customer's order
      // response. The previous flow waited for several Supabase reads plus
      // the print-job insert before returning success. Queue it after the
      // response so QR ordering feels immediate while the durable print job
      // is still created server-side.
      print = { attempted: true, printed: false, reason: "deferred", deferred: true }
      after(async () => {
        try {
          await printOrderSlip(orderId, orderResult.restaurant_id)
        } catch (error) {
          console.error("DEFERRED QR PRINT:", error)
        }
      })
    }
    let customerWhatsappUrl = null
    let restaurantWhatsappUrl = null
    let whatsapp = { restaurantNotification: false, customerConfirmation: false }

    /*
     * WhatsApp is optional. The QR/website order itself is never blocked.
     * When the plugin is ON, the restaurant can:
     * 1) receive an actual Cloud API notification at a configured staff/owner
     *    WhatsApp recipient;
     * 2) send an actual Cloud API order confirmation to the customer's number;
     * 3) offer a customer-side wa.me fallback that opens WhatsApp with the
     *    complete order slip addressed to the restaurant.
     *
     * A browser cannot silently send a WhatsApp message from the customer's
     * personal account. The wa.me fallback therefore requires the customer's
     * tap/confirmation. The Cloud API messages are sent from the restaurant's
     * registered Business number.
     */
    if (orderId && orderResult?.restaurant_id) {
      const { data: pluginRow, error: pluginError } = await supabaseCloudAdmin
        .from("restaurant_plugins")
        .select("enabled")
        .eq("restaurant_id", orderResult.restaurant_id)
        .in("plugin_code", ["whatsapp-invoice"])
        .order("plugin_code", { ascending: true })
        .limit(1)
        .maybeSingle()

      if (pluginError) console.error("WHATSAPP PLUGIN CHECK:", pluginError)

      if (pluginRow?.enabled === true) {
        try {
          const config = await getWhatsAppConfig(orderResult.restaurant_id)

          const { data: orderItems, error: orderItemsError } = await supabaseCloudAdmin
            .from("order_items")
            .select("item_name, quantity, line_total")
            .eq("order_id", orderId)
            .order("id")

          if (orderItemsError) throw new Error(orderItemsError.message)

          const { data: restaurant, error: restaurantError } = await supabaseCloudAdmin
            .from("restaurants")
            .select("name")
            .eq("id", orderResult.restaurant_id)
            .maybeSingle()

          if (restaurantError) throw new Error(restaurantError.message)

          const slipLines = [
            `🧾 New Order - ${restaurant?.name || "Restaurant"}`,
            `📍 ${orderResult.source_label || type}`,
            `🆔 ${orderId}`,
            "",
            "Items:",
            ...(orderItems || []).map(item =>
              `- ${item.item_name || "Item"} x${item.quantity} = ₹${item.line_total || 0}`
            ),
            "",
            `💰 Subtotal: ₹${orderResult.subtotal || 0}`,
            `🎁 Offer Discount: ₹${orderResult.discount_amount || 0}`,
            `💵 Total: ₹${orderResult.total_amount || 0}`,
            ...(customerName ? [`👤 ${customerName}`] : []),
            ...(customerPhone ? [`📱 ${customerPhone}`] : []),
            ...(overallNote ? [`📝 Note: ${overallNote}`] : [])
          ]
          const slip = slipLines.join("\n")

          // Customer -> restaurant: pre-filled WhatsApp chat.
          // This is intentionally a user-confirmed action, not a silent send.
          const restaurantRecipient = normalizeWhatsAppNumber(config.order_notification_recipient)
          if (restaurantRecipient && customerPhone) {
            restaurantWhatsappUrl =
              `https://wa.me/${restaurantRecipient}?text=${encodeURIComponent(slip)}`
          }

          // Restaurant -> staff/owner: actual Cloud API notification.
          if (config.send_qr_order_notification !== false && restaurantRecipient) {
            try {
              const result = await sendWhatsAppMessage({
                restaurantId: orderResult.restaurant_id,
                to: restaurantRecipient,
                type: "template",
                templateName: config.qr_order_template_name || "new_qr_order",
                language: config.invoice_template_language || "en_US",
                // Recommended Meta template:
                // {{1}} restaurant, {{2}} order id, {{3}} source,
                // {{4}} item summary, {{5}} total.
                templateParams: [
                  restaurant?.name || "Restaurant",
                  orderId,
                  orderResult.source_label || type,
                  (orderItems || []).map(item =>
                    `${item.item_name || "Item"} x${item.quantity}`
                  ).join(", ").slice(0, 900),
                  Number(orderResult.total_amount || 0).toFixed(2)
                ]
              })
              whatsapp.restaurantNotification = Boolean(result?.success)
            } catch (e) {
              console.error("WHATSAPP RESTAURANT ORDER NOTIFICATION:", e)
            }
          }

          // Restaurant -> customer: actual Cloud API confirmation.
          if (
            customerPhone &&
            config.send_order_confirmation !== false
          ) {
            try {
              const result = await sendWhatsAppMessage({
                restaurantId: orderResult.restaurant_id,
                to: customerPhone,
                type: "template",
                templateName: config.order_template_name || "order_confirmation",
                language: config.invoice_template_language || "en_US",
                templateParams: [
                  customerName || "Customer",
                  orderId,
                  String(orderResult.total_amount || 0)
                ]
              })
              whatsapp.customerConfirmation = Boolean(result?.success)
            } catch (e) {
              console.error("WHATSAPP CUSTOMER ORDER CONFIRMATION:", e)
            }
          }

          // Keep the legacy property name only as a compatibility alias.
          customerWhatsappUrl = restaurantWhatsappUrl
        } catch (e) {
          console.error("WHATSAPP QR ORDER FLOW:", e)
        }
      }
    }

    return Response.json({
      success: true,
      order: createdOrder || { ...orderResult, order_id: orderId },
      print,
      whatsapp,
      restaurant_whatsapp_url: restaurantWhatsappUrl,
      customer_whatsapp_url: customerWhatsappUrl,
      whatsapp_url: restaurantWhatsappUrl
    })
  } catch (error) {
    console.error("QR ORDER ERROR:", error)

    return Response.json(
      {
        success: false,
        error: "Order could not be created. Please try again."
      },
      { status: 400 }
    )
  }
}