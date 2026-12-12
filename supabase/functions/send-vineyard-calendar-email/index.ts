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
  if (!response.ok) throw new Error("Calendar email database request failed");
  return response.status === 204 ? null : response.json();
}

const home = "https://itemswap.co.uk/events";
const manage = home + "/subscription#";

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const body = await request.json().catch(() => null);
  const token = body?.token;
  if (typeof token !== "string" || !uuid.test(token)) return new Response(null, { status: 400 });

  try {
    const job = await rpc("get_vineyard_calendar_email", token);
    if (!job) return new Response(null, { status: 204 });
    const unsubscribe = manage + "unsubscribe=" + job.unsubscribe_token;
    let subject: string;
    let lines: string[];
    if (job.kind === "confirm") {
      subject = "Confirm your Vineyard School Events subscription";
      lines = [
        "Confirm your subscription to receive updates and reminders from Vineyard School Events.",
        manage + "confirm=" + job.confirmation_token,
        "This link expires after two days. If you didn’t request this, you can ignore this email.",
      ];
    } else {
      const date = eventDate.format(new Date(job.event_date + "T00:00:00Z"));
      const label = job.kind === "reminder" ? "School event reminder" : "New school event";
      subject = label + ": " + job.event_name.replace(/[\r\n]+/g, " ").slice(0, 140);
      lines = [
        job.event_name,
        date + (job.event_time ? " · " + job.event_time : ""),
        "Event details: " + home + "/view/" + job.event_id,
        "Unsubscribe from School Events email updates: " + unsubscribe,
      ];
    }
    const apiKey = Deno.env.get("RESEND_API_KEY");
    const sender = Deno.env.get("SCHOOL_SWAP_FROM_EMAIL");
    if (!apiKey || !sender) throw new Error("Calendar email is unconfigured");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "vineyard-calendar/" + token,
      },
      body: JSON.stringify({ from: sender, to: [job.email], subject, text: lines.join("\n\n") }),
    });
    if (!response.ok) {
      console.error("Calendar email provider returned HTTP", response.status);
      return new Response(null, { status: 502 });
    }
    await rpc("mark_vineyard_calendar_email_sent", token);
    return new Response(null, { status: 204 });
  } catch {
    console.error("Vineyard calendar email failed");
    return new Response(null, { status: 503 });
  }
});
