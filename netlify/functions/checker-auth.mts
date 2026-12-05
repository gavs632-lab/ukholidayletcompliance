import { getUser, login, signup, logout, confirmEmail, recoverPassword, requestPasswordRecovery, refreshSession, verifyRequestOrigin, AuthError } from '@netlify/identity';
import type { Config } from '@netlify/functions';

export default async (req: Request) => {
  const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
  try {
    if(req.method==='GET') {
      await refreshSession();
      const user=await getUser();
      return json({authenticated:!!user});
    }
    if(req.method!=='POST')return json({error:'Method not allowed'},405);
    verifyRequestOrigin(req);
    const raw=await req.text();
    if(raw.length>8192)return json({error:'Request too large'},413);
    let body;
    try {body=JSON.parse(raw);}catch{return json({error:'Invalid request'},400);}
    if(!body||typeof body!=='object')return json({error:'Invalid request'},400);
    const {action,email,password,token}=body;
    if(action==='logout'){await logout();return json({authenticated:false});}
    if(['signup','login','recovery'].includes(action)&& (typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email)))return json({error:'Enter a valid email address.'},422);
    if(['signup','login','reset'].includes(action)&&(typeof password!=='string'||password.length<8||password.length>128))return json({error:'Use a password between 8 and 128 characters.'},422);
    if(['confirm','reset'].includes(action)&&(typeof token!=='string'||token.length<1||token.length>2048))return json({error:'Invalid email link.'},422);
    if(action==='signup'){
      const user=await signup(email,password);
      if(user.confirmedAt) { await login(email,password); return json({authenticated:true,message:'Account created. Save your report below.'}); }
      return json({authenticated:false,message:'Check your email to confirm your account, then sign in here. Your report is kept in this browser while you confirm.'});
    }
    if(action==='login'){await login(email,password);return json({authenticated:true,message:'Signed in. You can save your report.'});}
    if(action==='confirm'){await confirmEmail(token);return json({authenticated:false,message:'Email confirmed. Sign in below to save your report.'});}
    if(action==='recovery'){await requestPasswordRecovery(email);return json({message:'If the address can receive a recovery email, a reset link is on its way.'});}
    if(action==='reset'){const user=await recoverPassword(token,password);if(!user.email)return json({error:'Password updated. Please sign in.'},400);await login(user.email,password);return json({authenticated:true,message:'Password updated. You can save your report.'});}
    return json({error:'Unknown account action'},400);
  }catch(error){
    return json({error:error instanceof AuthError&&error.status===403?'This action is unavailable. Check your email confirmation or try again.':'Account request failed. Check your details and email confirmation, then try again.'},error instanceof AuthError&&error.status===403?403:400);
  }
};
export const config: Config={path:'/api/checker-auth',rateLimit:{windowSize:60,windowLimit:20,aggregateBy:['ip','domain']}};
