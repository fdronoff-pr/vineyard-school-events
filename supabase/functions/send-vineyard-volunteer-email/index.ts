import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const eventDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

async function rpc(name: string, token: string) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const response = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ token_input: token }),
  });
  if (!response.ok) throw new Error("Confirmation database request failed");
  return response.status === 204 ? null : response.json();
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const body = await request.json().catch(() => null);
  const token = body?.token;
  if (typeof token !== "string" || !uuid.test(token)) return new Response(null, { status: 400 });

  try {
    const application = await rpc("get_vineyard_volunteer_email", token);
    if (!application) return new Response(null, { status: 204 });
    const date = eventDate.format(new Date(application.event_date + "T00:00:00Z"));
    const eventUrl = "https://itemswap.co.uk/events/view/" + application.event_id;
    const withdrawalUrl = eventUrl + "#withdraw=" + application.withdrawal_token;
    const text = [
      "Thank you for signing up to volunteer for " + application.event_name + " on " + date + ".",
      "Event details: " + eventUrl,
      "If you can no longer help, you can withdraw before 00:01 (UK time) on " + date + ":\n" + withdrawalUrl,
      "Vineyard School Events",
    ].join("\n\n");
    const apiKey = Deno.env.get("RESEND_API_KEY");
    const sender = Deno.env.get("SCHOOL_SWAP_FROM_EMAIL");
    if (!apiKey || !sender) throw new Error("Confirmation email is unconfigured");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "vineyard-volunteer/" + token,
      },
      body: JSON.stringify({
        from: sender,
        to: [application.email],
        subject: "Volunteer signup confirmed | Vineyard School Events",
        text,
      }),
    });
    if (!response.ok) {
      console.error("Confirmation provider returned HTTP", response.status);
      return new Response(null, { status: 502 });
    }
    await rpc("mark_vineyard_volunteer_email_sent", token);
    return new Response(null, { status: 204 });
  } catch {
    console.error("Vineyard volunteer confirmation failed");
    return new Response(null, { status: 503 });
  }
});
