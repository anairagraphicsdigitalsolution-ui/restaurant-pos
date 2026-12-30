import { supabaseCloudAdmin } from "@/lib/supabaseCloudServer"
import { rateLimit, rateLimitResponse } from "@/lib/publicRateLimit"

export const runtime = "nodejs"

export async function GET(req){
  const limit = rateLimit(req, "website-context", 120)
  if (!limit.ok) return rateLimitResponse(limit)
  try{
    const slug=new URL(req.url).searchParams.get("slug")?.trim()
    if(!slug)return Response.json({success:false,error:"Restaurant slug required"},{status:400})
    const {data:restaurant,error}=await supabaseCloudAdmin.from("restaurants")
      .select("id,name,slug,logo,description,cuisine,gst_enabled,gst_rate")
      .eq("slug",slug).maybeSingle()
    if(error||!restaurant)return Response.json({success:false,error:"Restaurant not found"},{status:404})
    const [{data:menu},{data:variants},{data:modifierLinks},{data:modifierGroups},{data:modifiers}]=await Promise.all([
      supabaseCloudAdmin.from("menu_items").select("id,name,price,category,image,description,active,item_type,combo_config").eq("restaurant_id",restaurant.id).eq("active",true).order("category").order("name"),
      supabaseCloudAdmin.from("menu_variants").select("id,menu_item_id,name,price_delta,active").eq("restaurant_id",restaurant.id).eq("active",true).order("created_at"),
      supabaseCloudAdmin.from("menu_item_modifier_groups").select("menu_item_id,modifier_group_id").eq("restaurant_id",restaurant.id),
      supabaseCloudAdmin.from("modifier_groups").select("id,name,selection_type,required,min_select,max_select,active").eq("restaurant_id",restaurant.id).eq("active",true),
      supabaseCloudAdmin.from("modifiers").select("id,group_id,name,price,active").eq("restaurant_id",restaurant.id).eq("active",true).order("name")
    ])
    const variantMap={}
    ;(variants||[]).forEach(v=>{if(!variantMap[v.menu_item_id])variantMap[v.menu_item_id]=[];variantMap[v.menu_item_id].push(v)})
    const groupMap=new Map((modifierGroups||[]).map(group=>[group.id,{...group,modifiers:(modifiers||[]).filter(modifier=>modifier.group_id===group.id)}]))
    const groupsByItem={}
    ;(modifierLinks||[]).forEach(link=>{
      const group=groupMap.get(link.modifier_group_id)
      if(!group||!group.modifiers.length)return
      if(!groupsByItem[link.menu_item_id])groupsByItem[link.menu_item_id]=[]
      groupsByItem[link.menu_item_id].push(group)
    })
    const menuWithVariants=(menu||[]).map(item=>({...item,variants:variantMap[item.id]||[],modifier_groups:groupsByItem[item.id]||[]}))
    const [{data:plugin},{data:settings},{data:offers}] = await Promise.all([
      supabaseCloudAdmin.from("restaurant_plugins").select("enabled").eq("restaurant_id",restaurant.id).eq("plugin_code","offers").maybeSingle(),
      supabaseCloudAdmin.from("plugin_settings").select("config").eq("restaurant_id",restaurant.id).eq("plugin_code","offers").maybeSingle(),
      supabaseCloudAdmin.from("offers").select("*").eq("restaurant_id",restaurant.id).eq("active",true)
    ])
    const masterEnabled=plugin?.enabled===true
    const offersEnabled=masterEnabled && settings?.config?.offers_enabled!==false
    const combosEnabled=masterEnabled && settings?.config?.combos_enabled!==false
    const visibleMenu=combosEnabled ? menuWithVariants : menuWithVariants.filter(item=>item?.item_type!=="combo")
    return Response.json({success:true,restaurant,menu:visibleMenu,offers:offersEnabled?(offers||[]):[],offers_combos:{enabled:masterEnabled,offers_enabled:offersEnabled,combos_enabled:combosEnabled}},{
      headers:{"Cache-Control":"public,max-age=30,stale-while-revalidate=60"}
    })
  }catch(e){
    return Response.json({success:false,error:"Unable to load website ordering"},{status:500})
  }
}
