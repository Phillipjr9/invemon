import {headers,guard,fail,HttpError} from '../core.mjs';
import {readMarketNews} from '../market-news.mjs';
export default async function handler(req,res){
 headers(res);
 try{guard(req,['GET']);let result;try{result=await readMarketNews();}catch{throw new HttpError(503,'Market headlines are temporarily unavailable. Please try again later.');}return res.status(200).json(result);}catch(error){return fail(res,error);}
}
