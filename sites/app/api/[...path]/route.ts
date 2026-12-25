import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../chatgpt-auth';
import {handle} from '../../../db/service.js';
export const dynamic='force-dynamic';
async function api(req:Request){
 return handle(req,env.DB,(env as {ADMIN_EMAILS?:string}).ADMIN_EMAILS,await getChatGPTUser());
}
export {api as GET,api as POST,api as PATCH,api as DELETE};
