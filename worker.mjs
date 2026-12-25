import { testingPage, validFeedback } from "./calendar-testing.mjs";
import { readScope, buildFeed } from "./calendar-feed.mjs";
const supabaseUrl = "https://gnxdeoqxtbvoirlmltjf.supabase.co";
const publishableKey = "sb_publishable_QszODofxtNdnPvX9tVXfVg__LFSr-_m";
const authCookie = "sb-gnxdeoqxtbvoirlmltjf-auth-token";
const groupCodes = ["YR", "Y1", "Y2", "Y3", "Y4", "Y5", "Y6"];
const eventsTable = "vineyard_events";
const suggestionsTable = "vineyard_suggestions";
const holidaysTable = "vineyard_holidays";
const activityCharacterLimit = 6000;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requestCookies(request) {
  return new Map((request.headers.get("Cookie") ?? "").split(/;\s*/).map(entry => {
    const separator = entry.indexOf("=");
    return [entry.slice(0, separator), entry.slice(separator + 1)];
  }));
}

function sessionToken(request) {
  const cookies = requestCookies(request);
  let session = cookies.get(authCookie) ?? "";
  if (!session) {
    for (let index = 0; cookies.has(authCookie + "." + index); index++) {
      session += cookies.get(authCookie + "." + index);
    }
  }
  try {
    session = decodeURIComponent(session);
    if (session.startsWith("base64-")) {
      const base64 = session.slice(7).replaceAll("-", "+").replaceAll("_", "/");
      session = new TextDecoder().decode(Uint8Array.from(atob(base64), char => char.charCodeAt(0)));
    }
    const token = JSON.parse(session)?.access_token;
    return typeof token === "string" ? token : null;
  } catch {
    return null;
  }
}

async function adminToken(request) {
  const token = sessionToken(request);
  if (!token) return null;
  const response = await fetch(supabaseUrl + "/auth/v1/user", {
    headers: { apikey: publishableKey, Authorization: "Bearer " + token },
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new RequestError(503, "Sign-in is temporarily unavailable.");
  const user = await response.json();
  if (!user.id || !user.email_confirmed_at) return null;
  return await database("rpc/is_vineyard_admin", { token, method: "POST", body: "{}" }) ? token : null;
}

async function database(path, { token, headers, ...options } = {}) {
  const response = await fetch(supabaseUrl + "/rest/v1/" + path, {
    ...options,
    headers: {
      apikey: publishableKey,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...headers,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!response.ok) {
    if (path === "rpc/request_vineyard_subscription" && response.status === 429) {
      throw new RequestError(429, "Too many subscription requests. Please try again later.");
    }
    if (response.status === 401 || response.status === 403) throw new RequestError(403, "You do not have access to this action.");
    if (path === holidaysTable && response.status === 409) {
      throw new RequestError(409, "A holiday with that name already exists on that date.");
    }
    if (response.status === 409 && (path === "rpc/save_vineyard_calendar_event" || path.startsWith(eventsTable + "?"))) {
      const problem = await response.json().catch(() => null);
      if (problem?.code === "23503" || problem?.code === "23514") {
        throw new RequestError(409, "The planning-session link is no longer valid. Refresh the calendar and check the linked event and its type.");
      }
    }
    if (path === suggestionsTable && response.status === 409) {
      const problem = await response.json().catch(() => null);
      if (problem?.code === "23503") throw new RequestError(409, "The related event is no longer available. Choose another event or leave the field blank.");
    }
    throw new RequestError(503, "Events are temporarily unavailable. Please try again.");
  }
  const content = await response.text();
  return content ? JSON.parse(content) : null;
}

async function allRows(query, token) {
  const entries = [];
  for (let offset = 0; ; offset = entries.length) {
    const records = await database(query + "&limit=500&offset=" + offset, { token });
    if (!records.length) return entries;
    entries.push(...records);
  }
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

function redirect(url, path) {
  return new Response(null, { status: 303, headers: { Location: new URL(path, url).href, "Cache-Control": "no-store" } });
}

async function jsonBody(request, url, limit = 16384) {
  if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json" || !request.body) {
    throw new RequestError(415, "Expected a JSON request.");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let value = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new RequestError(413, "The form is too long.");
      }
      value += decoder.decode(chunk.value, { stream: true });
    }
    const body = JSON.parse(value + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError();
    return body;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, "Invalid form data.");
  }
}

function calendarEventDate(value) {
  const date = typeof value === "string" ? value : "";
  if (!/^202[5-7]-(0[1-6]|09|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)
      || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new RequestError(400, "Choose a valid calendar date outside July and August, between 2025 and 2027.");
  }
  return date;
}

function formDetails(body, isEvent) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const groups = body.year_groups;
  if (!name || name.length > 120) throw new RequestError(400, "Enter a valid event name.");
  if (!isEvent && (!description || description.length > 2000)) {
    throw new RequestError(400, "Enter a valid suggestion description.");
  }
  if (!Array.isArray(groups) || groups.length > 7 || (!isEvent && !groups.length) || groups.some(group => !groupCodes.includes(group))) {
    throw new RequestError(400, "Select valid year groups.");
  }
  const details = { name, year_groups: groupCodes.filter(group => groups.includes(group)) };
  if (!isEvent) {
    const suggesterName = typeof body.suggester_name === "string" ? body.suggester_name.trim() : "";
    if (suggesterName.length > 120) throw new RequestError(400, "Suggester name must be 120 characters or fewer.");
    const relatedEventId = body.related_event_id || null;
    if (relatedEventId !== null && (typeof relatedEventId !== "string" || !uuidFormat.test(relatedEventId))) {
      throw new RequestError(400, "Choose a related event from the calendar.");
    }
    const relatedEventName = typeof body.related_event_name === "string" ? body.related_event_name.trim() : "";
    if (relatedEventName.length > 120) throw new RequestError(400, "Related public event must be 120 characters or fewer.");
    const preferredMonth = body.preferred_month === "" ? null : body.preferred_month ?? null;
    if (preferredMonth !== null && ((typeof preferredMonth !== "string" && typeof preferredMonth !== "number")
        || !/^(?:[1-9]|1[0-2])$/.test(String(preferredMonth)))) {
      throw new RequestError(400, "Choose a valid preferred month.");
    }
    return { ...details, description, suggester_name: suggesterName || null, related_event_id: relatedEventId,
      related_event_name: relatedEventName || null, preferred_month: preferredMonth === null ? null : Number(preferredMonth) };
  }
  const date = calendarEventDate(body.event_date);
  const eventTime = typeof body.event_time === "string" ? body.event_time.trim() : "";
  if (eventTime.length > 80 || !["confirmed", "planned"].includes(body.status)) {
    throw new RequestError(400, "Enter a valid time and status.");
  }
  const eventType = body.event_type ?? "event";
  if (!["event", "planning_session"].includes(eventType)) throw new RequestError(400, "Choose a valid event type.");
  const category = eventType === "planning_session" || body.event_category === "" ? null : body.event_category;
  if (category != null && !["internal", "internal_showcase", "external"].includes(category)) {
    throw new RequestError(400, "Choose a valid event category.");
  }
  const links = body.linked_event_ids;
  if (links !== undefined && (!Array.isArray(links) || (eventType !== "planning_session" && links.length) ||
      links.some(id => typeof id !== "string" || !uuidFormat.test(id)))) {
    throw new RequestError(400, "Select valid events for this planning session.");
  }
  const linkedIds = links === undefined ? undefined : [...new Set(links.map(id => id.toLowerCase()))];
  const linkedEventId = linkedIds ? linkedIds[0] ?? null : body.linked_event_id || null;
  if (linkedEventId !== null && (eventType !== "planning_session" || typeof linkedEventId !== "string" || !uuidFormat.test(linkedEventId))) {
    throw new RequestError(400, "Choose a linked event from the calendar.");
  }
  const location = body.location === undefined ? undefined : body.location;
  if (location != null && (typeof location !== "string" || location.trim().length > 160)) {
    throw new RequestError(400, "Use 160 characters or fewer for the event location.");
  }
  const parentsCanAttend = body.parents_can_attend;
  if (parentsCanAttend !== undefined && parentsCanAttend !== null && typeof parentsCanAttend !== "boolean") {
    throw new RequestError(400, "Choose a valid parent attendance option.");
  }
  const volunteerInput = body.volunteers_required;
  const volunteersRequired = volunteerInput === "" ? 0 : volunteerInput;
  if (volunteersRequired !== undefined && (!["number", "string"].includes(typeof volunteersRequired)
      || !/^\d{1,4}$/.test(String(volunteersRequired)) || Number(volunteersRequired) > 1000)) {
    throw new RequestError(400, "Enter a whole number of volunteers from 0 to 1000.");
  }
  const ideas = body.activity_ideas;
  if (ideas !== undefined && (!Array.isArray(ideas) || ideas.length > 1
      || ideas.some(idea => !validActivityIdea(idea)))) {
    throw new RequestError(400, `Event details have a ${activityCharacterLimit.toLocaleString("en-GB")}-character limit.`);
  }
  return { ...details, event_date: date, event_time: eventTime, status: body.status,
    event_type: eventType, linked_event_id: linkedEventId,
    ...(linkedIds ? { linked_event_ids: linkedIds } : {}),
    ...(category === undefined ? {} : { event_category: category }),
    ...(location === undefined ? {} : { location: location?.trim() || null }),
    ...(parentsCanAttend === undefined ? {} : { parents_can_attend: parentsCanAttend }),
    ...(volunteersRequired === undefined ? {} : { volunteers_required: Number(volunteersRequired) }),
    ...(ideas === undefined ? {} : { activity_ideas: ideas.map(idea => idea.trim()) }) };
}

function validActivityIdea(idea) {
  if (typeof idea !== "string" || idea.length > 65536) return false;
  const prefix = "<!--vineyard-rich-text-->";
  const length = idea.startsWith(prefix)
    ? activityLength(idea.slice(prefix.length))
    : Array.from(idea.trim()).length;
  return length > 0 && length <= activityCharacterLimit;
}

function activityLength(markup) {
  const text = markup
    .replace(/<\/(?:div|p|li)>(?=<(?:div|p|li)>)/g, "")
    .replace(/<\/?(?:div|p|li)>|<br>/g, "\n")
    .replace(/<\/?(?:b|strong|i|em|u|ul|ol)>/g, "")
    .replace(/&(amp|lt|gt|nbsp);/g, (_, entity) => entity === "nbsp" ? " " : "x")
    .trim();
  return Array.from(text).length;
}

function holidayDetails(body) {
  const field = name => typeof body[name] === "string" ? body[name].trim() : "";
  const name = field("name");
  const date = field("holiday_date");
  const end = field("end_date");
  const note = field("note");
  const idea = field("idea");
  const kind = field("kind");
  const countries = [...new Set(field("countries").toUpperCase().split(/[\s,]+/).filter(Boolean))].join(" ") || "WW";
  const validDate = value => /^202[5-7]-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!name || name.length > 120 || note.length > 500 || idea.length > 500) {
    throw new RequestError(400, "Enter a holiday name and keep optional notes and ideas to 500 characters each.");
  }
  if (!validDate(date) || (end && (!validDate(end) || end < date || end.slice(0, 7) !== date.slice(0, 7)))) {
    throw new RequestError(400, "Choose a valid date from 2025 to 2027. An end date must be on or after the start, in the same month.");
  }
  if (!["faith", "national", "cultural"].includes(kind)) throw new RequestError(400, "Choose a holiday type.");
  if (!/^(?:WW|(?:[A-Z]{2}|GB-(?:ENG|SCT|WLS))(?: (?:[A-Z]{2}|GB-(?:ENG|SCT|WLS))){0,4})$/.test(countries)
      || (countries !== "WW" && countries.split(" ").includes("WW"))) {
    throw new RequestError(400, "Enter up to five country codes, such as IE or IN, or leave the field blank for a globe.");
  }
  return { name, holiday_date: date, end_date: end || null, countries, kind, note, idea };
}

const holidayQuery = holidaysTable + "?select=id,holiday_date,end_date,name,countries,kind,note,idea&order=holiday_date,name,id";
const eventQuery = eventsTable + "?select=id,event_date,name,event_time,description,event_description,year_groups,status,event_type,event_category,linked_event_id,location,parents_can_attend,volunteers_required&order=event_date,sort_order,created_at,id";
const suggestionQuery = suggestionsTable + "?select=id,name,description,year_groups,suggester_name,related_event_id,related_event_name,preferred_month,created_at&order=created_at.desc,id";
const uuidFormat = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

async function logout(request, url) {
  if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
  const token = sessionToken(request);
  if (token) {
    const response = await fetch(supabaseUrl + "/auth/v1/logout?scope=local", {
      method: "POST",
      headers: { apikey: publishableKey, Authorization: "Bearer " + token },
    });
    if (!response.ok && ![401, 403, 404].includes(response.status)) {
      throw new RequestError(503, "Sign-out is temporarily unavailable. Please try again.");
    }
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of requestCookies(request).keys()) {
    if (cookie === authCookie || (cookie.startsWith(authCookie + ".") && /^\d+$/.test(cookie.slice(authCookie.length + 1)))) {
      headers.append("Set-Cookie", cookie + "=; Max-Age=0; Path=/; Secure; SameSite=Lax");
    }
  }
  return new Response(null, { status: 204, headers });
}

const photosTable = "vineyard_event_photos";
const photoLimit = 1572864;

async function calendarLinks(events, sessionId) {
  const sessions = new Map();
  for (const event of events) {
    event.linked_event_ids = event.linked_event_id ? [event.linked_event_id] : [];
    if (event.event_type === "planning_session") sessions.set(event.id, event);
  }
  if (sessions.size) {
    const rows = await allRows("vineyard_extra_event_links?select=session_id,event_id&order=session_id,event_id" +
      (sessionId ? "&session_id=eq." + sessionId : ""));
    for (const row of rows) {
      const session = sessions.get(row.session_id);
      if (session && session.linked_event_id !== row.event_id) session.linked_event_ids.push(row.event_id);
    }
  }
  return events;
}

async function linkedDetails(event) {
  await calendarLinks([event], event.id);
  const result = [];
  for (let start = 0; start < event.linked_event_ids.length; start += 80) {
    const ids = event.linked_event_ids.slice(start, start + 80);
    result.push(...await database(eventsTable + "?select=id,name,event_date&id=in.(" + ids.join(",") + ")"));
  }
  return result.sort((a,b) => a.event_date.localeCompare(b.event_date));
}

async function eventDetails(id) {
  const [event] = await database(eventQuery.replace("&order=", ",activity_ideas&order=") + "&id=eq." + id);
  if (!event) throw new RequestError(404, "This event is no longer on the calendar.");
  const [photos, volunteers, linkedEvents] = await Promise.all([
    allRows(photosTable + "?select=id&event_id=eq." + id + "&order=created_at,id"),
    volunteerRpc("vineyard_volunteer_availability", { target_event: id }),
    linkedDetails(event),
  ]);
  return json({ event, photos, volunteers, linkedEvents, linkedEvent: linkedEvents.find(row => row.id === event.linked_event_id) ?? linkedEvents[0] ?? null });
}

async function volunteerRpc(name, params, token) {
  return database("rpc/" + name, { token, method: "POST", body: JSON.stringify(params) });
}

async function volunteerApplication(request, url, id) {
  const body = await jsonBody(request, url, 4096);
  const field = name => typeof body[name] === "string" ? body[name].trim() : "";
  return json(await volunteerRpc("apply_vineyard_volunteer", {
    target_event: id,
    name_input: field("name"),
    year_input: field("year_group"),
    class_input: field("class_name"),
    phone_input: null,
    email_input: field("email"),
  }));
}

async function volunteerWithdrawal(request, url, id) {
  const { token } = await jsonBody(request, url, 1024);
  if (typeof token !== "string" || !uuidFormat.test(token)) {
    throw new RequestError(400, "This withdrawal link is invalid.");
  }
  return json(await volunteerRpc("withdraw_vineyard_volunteer", { target_event: id, token_input: token }));
}

async function volunteerList(request, id, countOnly) {
  const token = await adminToken(request);
  if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
  const volunteers = await volunteerRpc("list_vineyard_volunteers", { target_event: id }, token);
  return json(countOnly ? { count: volunteers.length } : volunteers);
}

async function servePhoto(id, method) {
  const [photo] = await database(photosTable + "?select=content_base64&id=eq." + id);
  if (!photo) throw new RequestError(404, "Photo not found.");
  const bytes = method === "HEAD" ? null : Uint8Array.from(atob(photo.content_base64), char => char.charCodeAt(0));
  return new Response(bytes, { headers: {
    "Content-Type": "image/jpeg",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
  } });
}

async function readPhoto(request) {
  if (request.headers.get("Content-Type") !== "image/jpeg" || !request.body) {
    throw new RequestError(415, "Choose a supported photo.");
  }
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > photoLimit) {
      await reader.cancel();
      throw new RequestError(413, "This photo is too large.");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  validatePhoto(bytes);

  let binary = "";
  for (let start = 0; start < size; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return btoa(binary);
}

function validatePhoto(bytes) {
  const size = bytes.length;
  if (size < 5 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes[size - 2] !== 255 || bytes[size - 1] !== 217) {
    throw new RequestError(400, "This photo is not a valid JPEG.");
  }
}

function eventPhotos(body) {
  const added = body.added_photos ?? [];
  const removed = body.removed_photo_ids ?? [];
  if (!Array.isArray(added) || !Array.isArray(removed) ||
      removed.some(id => typeof id !== "string" || !uuidFormat.test(id))) {
    throw new RequestError(400, "Invalid photo selection.");
  }
  for (const photo of added) {
    if (typeof photo !== "string" || photo.length > 2097152) throw new RequestError(413, "This photo is too large.");
    let bytes;
    try {
      bytes = Uint8Array.from(atob(photo), char => char.charCodeAt(0));
    } catch {
      throw new RequestError(400, "Invalid photo data.");
    }
    if (bytes.length > photoLimit) throw new RequestError(413, "This photo is too large.");
    validatePhoto(bytes);
  }
  return { added_photos: added, removed_photo_ids: removed };
}

async function managePhoto(request, url, eventId, photoId) {
  if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
  const token = await adminToken(request);
  if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
  if (request.method === "POST" && !photoId) {
    const content = await readPhoto(request);
    await database(photosTable, { token, method: "POST", body: JSON.stringify({ event_id: eventId, content_base64: content }) });
    return json({ success: true }, 201);
  }
  if (request.method === "DELETE" && photoId) {
    await database(photosTable + "?event_id=eq." + eventId + "&id=eq." + photoId, { token, method: "DELETE" });
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  throw new RequestError(405, "Method not allowed.");
}

async function addCelebrationEvent(request, url, holidayId) {
  const { event_date: date } = await jsonBody(request, url);
  const token = await adminToken(request);
  if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
  const linkedEvent = () => database(eventsTable + "?select=id&source_holiday_id=eq." + holidayId, { token });
  const [existing] = await linkedEvent();
  if (existing) return json({ id: existing.id, created: false });

  const [holiday] = await database(holidayQuery + "&id=eq." + holidayId, { token });
  if (!holiday) throw new RequestError(404, "This celebration is no longer listed.");
  const summer = ["07", "08"].includes(holiday.holiday_date.slice(5, 7));
  if (typeof date !== "string" || (!summer && (date < holiday.holiday_date || date > (holiday.end_date ?? holiday.holiday_date)))) {
    throw new RequestError(400, "Choose a day from this celebration.");
  }

  const note = holiday.note.split("\n").filter(line => !line.startsWith("Association: ")).join(" ").trim();
  const description = note && note !== "UNESCO-listed international observance."
    ? note : "Pupils explore what " + holiday.name + " marks and why people observe it.";
  const details = formDetails({
    name: holiday.name, event_date: date, activity_ideas: [description], year_groups: groupCodes, status: "planned",
  }, true);
  const [saved] = await database(eventsTable + "?on_conflict=source_holiday_id", {
    token, method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ ...details, source_holiday_id: holidayId }),
  });
  if (saved) return json({ id: saved.id, created: true }, 201);
  const [concurrent] = await linkedEvent();
  if (!concurrent) throw new RequestError(409, "The event list changed. Please try again.");
  return json({ id: concurrent.id, created: false });
}

async function rescheduleEvent(request, url, id, token) {
  const body = await jsonBody(request, url, 1024);
  const date = calendarEventDate(body.event_date);
  const previousDate = calendarEventDate(body.previous_date);
  const query = eventsTable + "?select=id,event_date&id=eq." + id;
  const [saved] = await database(query + "&event_date=eq." + previousDate, {
    token, method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ event_date: date }),
  });
  if (saved) return json(saved);
  const [current] = await database(query, { token });
  if (!current) throw new RequestError(404, "This event is no longer on the calendar.");
  if (current.event_date === date) return json(current);
  throw new RequestError(409, "This event has already moved. Refresh the calendar and try again.");
}

async function api(request, url, path) {
  const method = request.method;
  if (path === "/api/calendar-testing/invite") {
    if (method !== "POST") throw new RequestError(405,"Method not allowed.");
    const body = await jsonBody(request,url,4096);
    const token = await adminToken(request);
    if (!token) throw new RequestError(403,"Sign in as a calendar administrator to send invitations.");
    const result = await fetch(supabaseUrl+"/functions/v1/send-vineyard-test-invites",{
      method:"POST",headers:{apikey:publishableKey,Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    if (!result.ok) throw new RequestError(result.status===400?400:503,"Couldn’t confirm sending. Check the addresses and try again.");
    return json(await result.json());
  }
  if (path === "/api/calendar-testing") {
    if (method === "GET") {
      const token = await adminToken(request);
      if (!token) throw new RequestError(403, "Admin access required.");
      return json(await allRows("vineyard_calendar_feedback?select=created_at,name,device,tasks,answers&order=created_at.desc,id.desc",token));
    }
    if (method !== "POST") throw new RequestError(405, "Method not allowed.");
    const data = await jsonBody(request,url);
    if (!validFeedback(data)) throw new RequestError(400,"Please check your answers.");
    const {name,device,tasks,answers} = data;
    await database("vineyard_calendar_feedback",{method,body:JSON.stringify({name:name.trim()||null,device,tasks,answers})});
    return json({success:true},201);
  }
  const celebrationEvent = /^\/api\/admin\/holidays\/([^/]+)\/event$/.exec(path);
  if (method === "POST" && celebrationEvent && uuidFormat.test(celebrationEvent[1])) {
    return addCelebrationEvent(request, url, celebrationEvent[1]);
  }
  if (path === "/api/session" && method === "GET") return json({ signedIn: Boolean(await adminToken(request)) });
  if (path === "/api/logout" && method === "POST") return logout(request, url);
  if (path === "/api/calendar.ics" && ["GET", "HEAD"].includes(method)) {
    let scope;
    try { scope = readScope(url.searchParams); }
    catch (error) { throw new RequestError(400, error.message); }
    const base = eventsTable + "?select=id,name,event_date,event_time,year_groups,status,event_type,volunteers_required,created_at&status=eq.confirmed&order=event_date,id";
    const rows = scope.type === "event"
      ? await allRows(base + "&id=eq." + scope.id)
      : await allRows(base + "&event_date=gte." + scope.year + "-" + String(scope.months[0]).padStart(2, "0") + "-01"
          + "&event_date=lt." + new Date(Date.UTC(scope.year, scope.months.at(-1), 1)).toISOString().slice(0, 10));
    return new Response(method === "HEAD" ? null : buildFeed(rows, scope, url.origin), {
      headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (path === "/api/events" && method === "GET") return json(await calendarLinks(await allRows(eventQuery)));
  const subscription = /^\/api\/subscriptions(?:\/(confirm|unsubscribe))?$/.exec(path);
  if (subscription && method === "POST") {
    const body = await jsonBody(request, url, 2048);
    if (!subscription[1]) {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new RequestError(400, "Enter a valid email address.");
      }
      const legacyGroup = body.year_group == null || body.year_group === "" ? [] : [body.year_group];
      const yearGroups = body.year_groups === undefined ? legacyGroup : body.year_groups;
      if (!Array.isArray(yearGroups) || yearGroups.length > groupCodes.length || !yearGroups.every(group => groupCodes.includes(group))) {
        throw new RequestError(400, "Choose valid year groups.");
      }
      await database("rpc/request_vineyard_subscription", {
        method, body: JSON.stringify({ email_input: email, year_groups_input: yearGroups }),
      });
      return json({ success: true }, 202);
    }
    if (typeof body.token !== "string" || !uuidFormat.test(body.token)) throw new RequestError(400, "This email link is invalid.");
    const success = await database("rpc/manage_vineyard_subscription", {
      method, body: JSON.stringify({ token_input: body.token, action_input: subscription[1] }),
    });
    return json({ success });
  }
  if (path === "/api/holidays" && method === "GET") {
    const token = await adminToken(request);
    if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
    return json(await allRows(holidayQuery, token));
  }
  const event = /^\/api\/events\/([^/]+)$/.exec(path);
  if (method === "GET" && event && uuidFormat.test(event[1])) return eventDetails(event[1]);
  const application = /^\/api\/events\/([^/]+)\/volunteers(\/withdraw)?$/.exec(path);
  if (method === "POST" && application && uuidFormat.test(application[1])) {
    return application[2] ? volunteerWithdrawal(request, url, application[1]) : volunteerApplication(request, url, application[1]);
  }
  const volunteers = /^\/api\/admin\/events\/([^/]+)\/volunteers$/.exec(path);
  if (method === "GET" && volunteers && uuidFormat.test(volunteers[1])) {
    return volunteerList(request, volunteers[1], url.searchParams.get("count") === "1");
  }
  const photo = /^\/api\/admin\/events\/([^/]+)\/photos(?:\/([^/]+))?$/.exec(path);
  if (photo && uuidFormat.test(photo[1]) && (!photo[2] || uuidFormat.test(photo[2]))) {
    return managePhoto(request, url, photo[1], photo[2]);
  }
  if (path === "/api/suggestions" && method === "POST") {
    const details = formDetails(await jsonBody(request, url), false);
    await database(suggestionsTable, { method, body: JSON.stringify(details) });
    return json({ success: true }, 201);
  }
  if (path === "/api/admin/holidays" && method === "GET") {
    const token = await adminToken(request);
    if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
    const [holidays, events] = await Promise.all([
      allRows(holidayQuery, token),
      allRows(eventsTable + "?select=id,source_holiday_id&source_holiday_id=not.is.null&order=id", token),
    ]);
    const links = new Map(events.map(event => [event.source_holiday_id, event.id]));
    return json(holidays.map(holiday => ({ ...holiday, linked_event_id: links.get(holiday.id) ?? null })));
  }
  const holiday = /^\/api\/admin\/holidays(?:\/([^/]+))?$/.exec(path);
  if (holiday && ((!holiday[1] && method === "POST") || (holiday[1] && uuidFormat.test(holiday[1]) && method === "DELETE"))) {
    if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
    const token = await adminToken(request);
    if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
    const headers = { Prefer: "return=representation" };
    if (method === "POST") {
      const details = holidayDetails(await jsonBody(request, url));
      const [saved] = await database(holidaysTable, { token, method, headers, body: JSON.stringify(details) });
      return json(saved, 201);
    }
    const removed = await database(holidaysTable + "?id=eq." + holiday[1], { token, method, headers });
    if (!removed?.length) throw new RequestError(404, "This holiday is no longer on the calendar.");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  const subscriber = /^\/api\/admin\/subscribers(?:\/([^/]+))?$/.exec(path);
  if (subscriber) {
    const token = await adminToken(request);
    if (!token) throw new RequestError(403, "Administrator access required.");
    if (!subscriber[1] && method === "GET") {
      const subscribers = await allRows("rpc/list_vineyard_subscribers?order=email,id", token);
      return json({ subscribers });
    }
    if (subscriber[1] && method === "DELETE" && uuidFormat.test(subscriber[1])) {
      if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
      const removed = await database("rpc/remove_vineyard_subscriber", {
        token, method: "POST", body: JSON.stringify({ subscriber_id: subscriber[1] }),
      });
      return json({ removed });
    }
    throw new RequestError(405, "Method not allowed.");
  }
  const resource = /^\/api\/admin\/(events|suggestions)(?:\/([a-f\d-]{36}))?$/.exec(path);
  const reschedule = /^\/api\/admin\/events\/([^/]+)\/date$/.exec(path);
  const isReschedule = method === "PATCH" && reschedule && uuidFormat.test(reschedule[1]);
  if (path !== "/api/admin" && !resource && !isReschedule) throw new RequestError(404, "Not found.");
  const token = await adminToken(request);
  if (!token) throw new RequestError(403, "Sign in with the authorised administrator account.");
  if (isReschedule) return rescheduleEvent(request, url, reschedule[1], token);
  if (path === "/api/admin" && method === "GET") {
    const [events, suggestions] = await Promise.all([allRows(eventQuery, token).then(events => calendarLinks(events)), allRows(suggestionQuery, token)]);
    return json({ events, suggestions });
  }
  const isCreate = path === "/api/admin/events" && method === "POST";
  const isEdit = resource?.[1] === "events" && resource[2] && uuidFormat.test(resource[2]) && method === "PATCH";
  if (isCreate || isEdit) {
    const body = await jsonBody(request, url, 12 * 1024 * 1024);
    const details = formDetails(body, true);
    if (isEdit && (details.linked_event_ids ?? [details.linked_event_id]).some(id => id?.toLowerCase() === resource[2].toLowerCase())) {
      throw new RequestError(400, "Choose a different event to link to this planning session.");
    }
    const suggestionId = isCreate ? body.suggestion_id ?? null : null;
    if (suggestionId !== null && (typeof suggestionId !== "string" || !uuidFormat.test(suggestionId))) {
      throw new RequestError(400, "Invalid suggestion.");
    }
    const id = await database("rpc/save_vineyard_calendar_event", {
      token, method: "POST", body: JSON.stringify({
        details, existing_id: isEdit ? resource[2] : null, source_suggestion_id: suggestionId, ...eventPhotos(body),
      }),
    });
    if (!id) throw new RequestError(isEdit ? 404 : 409, isEdit ? "This event is no longer on the calendar." : "This suggestion has already been handled.");
    return json({ success: true }, isEdit ? 200 : 201);
  }
  if (resource?.[2] && uuidFormat.test(resource[2]) && method === "DELETE") {
    if (request.headers.get("Origin") !== url.origin) throw new RequestError(403, "Invalid request origin.");
    const table = resource[1] === "events" ? eventsTable : suggestionsTable;
    const deleted = await database(table + "?id=eq." + resource[2], {
      token, method, ...(table === eventsTable ? { headers: { Prefer: "return=representation" } } : {}),
    });
    if (table === eventsTable && !deleted?.length) throw new RequestError(409, "Only future events can be removed. Refresh the calendar if this event has already been removed.");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  throw new RequestError(405, "Method not allowed.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/events" && !url.pathname.startsWith("/events/")) return new Response("Not found", { status: 404 });
    const path = url.pathname.slice("/events".length).replace(/\/$/, "");
    const publicEvent = /^\/view\/([^/]+)$/.exec(path);
    const editor = /^\/admin\/(edit|photos)\/([^/]+)$/.exec(path);
    const photo = /^\/photos\/([^/]+)$/.exec(path);
    const adminPage = path === "/admin" || path === "/admin/add" || Boolean(editor && uuidFormat.test(editor[2]));
    const staticAsset = ["/hero-background.jpg", "/juniper-calendar.js"].includes(path);
    try {
      if (path.startsWith("/api/")) return await api(request, url, path);
      if (path === "/calendar-testing" || path === "/admin/calendar-testing") {
        if (!["GET","HEAD"].includes(request.method)) throw new RequestError(405,"Method not allowed.");
        const review = path === "/admin/calendar-testing";
        if (review && !await adminToken(request)) return redirect(url,"/events/login?access=denied");
        return testingPage(review,request.method);
      }
      const photoRequest = photo && uuidFormat.test(photo[1]);
      if (!adminPage && !photoRequest && !staticAsset && !(publicEvent && uuidFormat.test(publicEvent[1])) &&
          !["", "/suggest", "/login", "/subscription"].includes(path)) return new Response("Not found", { status: 404 });
      if (!["GET", "HEAD"].includes(request.method)) return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      if (photoRequest) return await servePhoto(photo[1], request.method);
      const calendarEmbed = url.searchParams.get("embed") === "calendar";
      if (path === "" && !calendarEmbed) {
        return redirect(url, await adminToken(request) ? "/events/admin" : "/events/login");
      }
      if (publicEvent && !calendarEmbed && !await adminToken(request)) {
        url.searchParams.set("embed", "calendar");
        return redirect(url, url.pathname + url.search);
      }
      if (adminPage && !await adminToken(request)) return redirect(url, "/events/login?access=denied");
      if (editor?.[1] === "photos") return redirect(url, "/events/admin/edit/" + editor[2]);
      if (path === "/login" && await adminToken(request)) return redirect(url, "/events/admin");
      url.pathname = staticAsset ? path : "/";
      url.search = "";
      const assetRequest = new Request(url, request);
      if (adminPage || path === "/login") {
        assetRequest.headers.delete("If-None-Match");
        assetRequest.headers.delete("If-Modified-Since");
      }
      const response = await env.ASSETS.fetch(assetRequest);
      if (adminPage || path === "/login") {
        const privateResponse = new Response(response.body, response);
        privateResponse.headers.set("Cache-Control", "no-store");
        return privateResponse;
      }
      return response;
    } catch (error) {
      if (!(error instanceof RequestError)) console.error("School Events request failed", error.name);
      return json({ error: error instanceof RequestError ? error.message : "Events are temporarily unavailable. Please try again." }, error.status ?? 503);
    }
  },
};
