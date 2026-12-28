import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleDevClient } from './google-dev.mjs';
import { DEV_API } from './firenze.mjs';

const account = 'admin@example.com';
const project = 'nido-api-9ed65';
const base = Date.parse('2026-12-27T22:00:00Z');
const jwt = (now, claims = {}) => 'header.' + Buffer.from(JSON.stringify({
  aud:project,iss:'https://securetoken.google.com/'+project,email:account,email_verified:true,
  firebase:{sign_in_provider:'google.com'},exp:Math.floor(now/1000)+3600,...claims
})).toString('base64url') + '.signature';
const ok = (body) => Response.json(body);
function fixture({claims = {}, signInStatus=200, adminStatus=200, isNewUser=false} = {}) {
  let time=base; const calls=[]; let gcloudCalls=0;
  const client=createGoogleDevClient({account,apiKey:'fixture-key',now:()=>time,
    getGoogleToken:async a=>{assert.equal(a,account);gcloudCalls++;return 'google-access-secret';},
    fetchImpl:async (u,o)=>{
      calls.push({url:String(u),opts:o});
      if(u.host==='identitytoolkit.googleapis.com') return signInStatus===200?
        ok({idToken:jwt(time,claims),refreshToken:'refresh-secret',isNewUser}):new Response('google-access-secret',{status:signInStatus});
      if(u.host==='securetoken.googleapis.com') return ok({id_token:jwt(time),refresh_token:'rotated-secret'});
      if(u.pathname==='/api/agents/runs') return adminStatus===200?ok({items:[]}):new Response('internal-debug',{status:adminStatus});
      return ok({concertsCount:12});
    }
  });
  return {client,calls,advance:()=>{time+=3590000;},gcloudCalls:()=>gcloudCalls};
}
test('Google credential is sent only to Firebase, admin guard verified, and Nido receives Firebase token', async()=>{
  const f=fixture(); await f.client.check();
  assert.equal(f.gcloudCalls(),1);
  const body=JSON.parse(f.calls[0].opts.body);
  assert.equal(body.autoCreate,false);assert.equal(body.returnSecureToken,true);
  assert.equal(new URLSearchParams(body.postBody).get('access_token'),'google-access-secret');
  await f.client.preview({windowKey:'2026-12-29'});
  assert.ok(f.calls[2].url.startsWith(DEV_API));
  assert.equal(f.calls[2].opts.headers.Authorization,'Bearer '+jwt(base));
  assert.doesNotMatch(JSON.stringify(f.calls.slice(1)),/google-access-secret|refresh-secret/);
});
test('expired token refreshes in memory and rechecks admin; no repeat Google exchange',async()=>{
  const f=fixture();await f.client.check();f.advance();
  await f.client.preview({windowKey:'2026-12-29'});
  assert.equal(f.gcloudCalls(),1);
  assert.match(f.calls[2].url,/securetoken.googleapis.com/);
  assert.equal(new URLSearchParams(f.calls[2].opts.body).get('refresh_token'),'refresh-secret');
  assert.match(f.calls[3].url,/api\/agents\/runs/);
  assert.match(f.calls[4].url,/preview-sources/);
});
test('wrong identity/project, new-user marker, rejected exchange, non-admin fail closed; redacted error',async()=>{
  for(const params of [{claims:{email:'other@example.com'}},{claims:{aud:'prod'}},{isNewUser:true},{signInStatus:400},{adminStatus:403}]){
    const f=fixture(params);
    await assert.rejects(f.client.preview({windowKey:'2026-12-29'}),e=>!(/google-access-secret|refresh-secret|internal-debug/.test(e.message)));
    assert.equal(f.calls.some(c=>c.url.includes('preview-sources')),false);
  }
});
