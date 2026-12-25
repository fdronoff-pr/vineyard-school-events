import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const subject = "Help test The Vineyard School events calendar";
const invitation = "Dear parents and carers,\n\nCould you spare 10–15 minutes to try The Vineyard School’s events calendar? We’d like to know how easy it is to find events and keep up with what’s happening at school.\n\nStart here:\nhttps://itemswap.co.uk/events/calendar-testing\n\nOpen the calendar from the testing page, try the tasks and choose a result for each one. If something is confusing or doesn’t work, please tell us where you got stuck. You can skip any task and leave your name blank.\n\nPlease only sign up for events marked as tests. Email subscriptions and changes to your phone calendar are real, so feel free to skip those tasks too.\n\nThank you for helping us improve the calendar!";

const schoolEmail = "info@vineyard.richmond.sch.uk";
const schoolWebsite = "https://www.vineyard.richmond.sch.uk/";
const address = ["Friars Stile Road", "Richmond", "Surrey", "TW10 6NE"];
const testUrl = "https://itemswap.co.uk/events/calendar-testing";
const text = [invitation, "", "The Vineyard School", ...address, "", "e: "+schoolEmail, "w: "+schoolWebsite].join("\n");
const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#242b3a">
${invitation.split("\n\n").map(p=>'<p style="margin:0 0 16px">'+p.replace("\n","<br>").replace(testUrl,'<a style="color:#1b3270" href="'+testUrl+'">'+testUrl+'</a>')+'</p>').join("")}
<div style="font:14px/20px Arial,sans-serif;color:#1b3270">
<img src="https://itemswap.co.uk/events/vineyard-crest-navy.png" width="62" height="52" alt="" style="display:block;border:0">
<p style="margin:8px 0 10px"><strong style="font-size:16px">The Vineyard School</strong><br>${address.join("<br>")}</p>
e: <a style="color:#1b3270" href="mailto:${schoolEmail}">${schoolEmail}</a><br>
w: <a style="color:#1b3270" href="${schoolWebsite}">${schoolWebsite}</a>
</div></div>`;

Deno.serve(async req => {
  const fail = (status:number) => Response.json({sent:0},{status});
  if (req.method !== "POST") return fail(405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return fail(401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const headers = {authorization, apikey:Deno.env.get("SUPABASE_ANON_KEY")!, "Content-Type":"application/json"};
  try {
    const user = await fetch(url+"/auth/v1/user",{headers});
    if (!user.ok || !(await user.json()).email_confirmed_at) return fail(401);
    const access = await fetch(url+"/rest/v1/rpc/is_vineyard_admin",{method:"POST",headers,body:"{}"});
    if (!access.ok || await access.json() !== true) return fail(403);
    const {emails,id} = await req.json();
    if (!Array.isArray(emails) || !emails.length || emails.length>100 ||
      typeof id!=="string" || !/^[a-f0-9-]{36}$/.test(id) ||
      emails.some(v=>typeof v!=="string" || v.length>254 || !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v))) return fail(400);
    const from = Deno.env.get("SCHOOL_SWAP_FROM_EMAIL");
    const key = Deno.env.get("RESEND_API_KEY");
    if (!from || !key) return fail(503);
    const recipients = [...new Set(emails.map(v=>v.toLowerCase()))];
    const response = await fetch("https://api.resend.com/emails/batch",{
      method:"POST", headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"calendar-testing/"+id},
      body:JSON.stringify(recipients.map(email=>({from,to:[email],subject,text,html})))
    });
    if (!response.ok || (await response.json()).data?.length!==recipients.length) return fail(502);
    return Response.json({sent:recipients.length});
  } catch { return fail(503); }
});
