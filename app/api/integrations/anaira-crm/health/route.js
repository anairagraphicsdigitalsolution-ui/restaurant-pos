import {NextResponse} from 'next/server'
import {supabaseCloudAdmin} from '@/lib/supabaseCloudServer'
import {requireApiUser} from '@/lib/serverAuth'
import {resolveRestaurantForUser} from '@/lib/restaurantResolver'
export const runtime='nodejs'
export async function GET(req){const started=Date.now();try{const user=await requireApiUser(req);const {restaurantId}=await resolveRestaurantForUser(user);const {data:c,error}=await supabaseCloudAdmin.from('anaira_crm_connections').select('id,status,last_sync_at,last_error,last_event_at,last_event_status,connection_version').eq('restaurant_id',restaurantId).maybeSingle();if(error)throw error;if(!c)return NextResponse.json({ok:true,status:'disconnected',latency_ms:Date.now()-started});return NextResponse.json({ok:c.status==='connected',status:c.status,latency_ms:Date.now()-started,connection_version:c.connection_version,last_sync_at:c.last_sync_at,last_event_at:c.last_event_at,last_event_status:c.last_event_status,last_error:c.last_error})}catch(e){return NextResponse.json({ok:false,status:'failed',latency_ms:Date.now()-started,error:e.message},{status:400})}}
