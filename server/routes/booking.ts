// B8 booking routes: authenticated link/settings routes plus the public,
// token-only visitor pages and JSON endpoints.
import type { IncomingMessage, ServerResponse } from "node:http";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { crmWorkspaceId } from "../crm.ts";
import type { BookingManager } from "../booking.ts";
import { BookingError } from "../booking.ts";
import type { CrmActor } from "../../shared/crm.ts";

export interface BookingRoutesDeps {
  booking(): BookingManager | null;
  actorFor?(auth: RequestAuth): CrmActor;
  now?(): number;
}

function actorFor(auth: RequestAuth): CrmActor {
  if (ownerOrAdmin(auth)) {
    if (auth.kind === "loopback")
      return { id: "owner", role: "owner", kind: "person", name: "Owner" };
    return { id: `session:${auth.session.id}`, role: "admin", kind: "person" };
  }
  if (auth.kind === "session")
    return { id: `session:${auth.session.id}`, role: "member", kind: "person" };
  return { id: "member", role: "member", kind: "person" };
}

async function body(
  ctx: RouteContext,
  maxBytes = 64 * 1024,
): Promise<Record<string, unknown>> {
  const value = await ctx.readBody(ctx.req, maxBytes);
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new BookingError(400, "Send a JSON object.");
  return value as Record<string, unknown>;
}

function workspaceFrom(
  ctx: RouteContext,
  payload?: Record<string, unknown>,
): string {
  const raw =
    ctx.url.searchParams.get("workspace") ??
    ctx.url.searchParams.get("workspaceId") ??
    payload?.workspaceId ??
    payload?.workspace;
  return crmWorkspaceId(
    typeof raw === "string" && raw.trim() ? raw : undefined,
  );
}

function fail(ctx: RouteContext, error: unknown): void {
  const status = (error as { status?: number }).status ?? 500;
  const errors = (error as { errors?: Record<string, string> }).errors;
  ctx.json(ctx.res, status, {
    error:
      error instanceof Error ? error.message : "The booking request failed.",
    ...(errors ? { errors } : {}),
  });
}

/** Authenticated routes behind the normal request gate. */
export function createBookingRoutes(deps: BookingRoutesDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, res } = ctx;
    if (path !== "/api/booking" && !path.startsWith("/api/booking/"))
      return PASS;
    const manager = deps.booking();
    if (!manager) {
      ctx.json(res, 503, { error: "Booking is not available yet." });
      return;
    }
    const actor = deps.actorFor ? deps.actorFor(ctx.auth) : actorFor(ctx.auth);
    try {
      if (path === "/api/booking" || path === "/api/booking/") {
        if (method === "GET") {
          const workspaceId = workspaceFrom(ctx);
          ctx.json(res, 200, {
            booking: manager.getSettings(workspaceId, actor),
          });
          return;
        }
        if (method === "PATCH" || method === "PUT") {
          const payload = await body(ctx);
          const workspaceId = workspaceFrom(ctx, payload);
          ctx.json(res, 200, {
            ok: true,
            booking: manager.saveSettings(workspaceId, actor, payload),
          });
          return;
        }
        ctx.json(res, 405, { error: "Method not allowed." });
        return;
      }
      if (path === "/api/booking/link" && method === "POST") {
        const payload = await body(ctx);
        const workspaceId = workspaceFrom(ctx, payload);
        ctx.json(res, 200, {
          ok: true,
          booking: manager.createLink(workspaceId, actor),
        });
        return;
      }
      if (path === "/api/booking/bookings" && method === "GET") {
        const workspaceId = workspaceFrom(ctx);
        ctx.json(res, 200, manager.listBookings(workspaceId, actor));
        return;
      }
      ctx.json(res, 404, { error: "Booking route not found." });
    } catch (error) {
      fail(ctx, error);
    }
  };
}

// ---------------------------------------------------------------- public visitor routes

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] ?? char,
  );
}

function pageShell(title: string, body: string, script = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.45}
*{box-sizing:border-box}
body{margin:0;background:#f6f6f4;color:#1b1b1b}
main{max-width:34rem;margin:0 auto;padding:1.25rem 1rem 3rem}
.card{background:#fff;border:1px solid #ddd;border-radius:14px;padding:1.1rem;margin:0 0 1rem;box-shadow:0 1px 2px #0000000a}
h1{font-size:1.45rem;margin:.2rem 0 .4rem}
h2{font-size:1.05rem;margin:1.2rem 0 .6rem}
p{margin:.4rem 0}
.muted{color:#626262;font-size:.92rem}
.slot-list{display:grid;gap:.65rem;margin:.6rem 0}
.day{font-weight:600;margin-top:.7rem;font-size:.95rem}
.slots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}
button,.button{font:inherit;border:1px solid #b9b9b9;background:#fff;color:inherit;border-radius:10px;padding:.72rem .8rem;cursor:pointer;min-height:44px;width:100%;text-align:center}
button.primary{background:#1f5f46;border-color:#1f5f46;color:#fff;font-weight:600}
button.slot{font-weight:600}
button:disabled{opacity:.55;cursor:default}
label{display:block;font-weight:600;margin:.75rem 0 .25rem;font-size:.93rem}
input,textarea{font:inherit;width:100%;padding:.72rem .75rem;border:1px solid #b9b9b9;border-radius:10px;background:#fff;color:inherit;min-height:44px}
textarea{min-height:88px;resize:vertical}
.error{background:#fdecec;border:1px solid #e6b3b3;color:#8a1f1f;border-radius:10px;padding:.65rem .75rem;margin:.7rem 0;font-size:.93rem}
.success{background:#eaf5ee;border:1px solid #b6d9c4;color:#175236;border-radius:10px;padding:.75rem;margin:.7rem 0}
.hidden{display:none!important}
.row{display:grid;gap:.5rem;grid-template-columns:1fr 1fr}
@media (prefers-color-scheme:dark){body{background:#141414;color:#ececec}.card{background:#1e1e1e;border-color:#333}input,textarea,button{background:#252525;color:#ececec;border-color:#555}button.primary{background:#2f7a5b;border-color:#2f7a5b;color:#fff}.muted{color:#aaa}button.slot{border-color:#555}}
@media (max-width:24rem){.row{grid-template-columns:1fr}.slots{gap:.45rem}}
</style>
</head>
<body><main>${body}</main>${script ? `<script>${script}</script>` : ""}</body>
</html>`;
}

function configureScript(): string {
  return `async function api(path, options){const res=await fetch(path,{headers:{"content-type":"application/json"},...options});let data={};try{data=await res.json()}catch{}if(!res.ok){const err=new Error(data&&data.error?data.error:"Something went wrong. Try again.");err.status=res.status;err.data=data;throw err}return data}
function showError(el,message){el.textContent=message||"Something went wrong. Try again.";el.classList.remove("hidden")}
function hideError(el){el.classList.add("hidden");el.textContent=""}
function renderSlots(container,slots,onPick){container.innerHTML="";if(!slots.length){const p=document.createElement("p");p.className="muted";p.textContent="No free times in the next two weeks. Check back soon.";container.appendChild(p);return}const byDay=new Map();for(const slot of slots){const key=slot.local.date;if(!byDay.has(key))byDay.set(key,[]);byDay.get(key).push(slot)}for(const [day,list] of byDay){const h=document.createElement("div");h.className="day";const d=new Date(list[0].start);let heading=day;try{heading=new Intl.DateTimeFormat(undefined,{weekday:"long",day:"numeric",month:"long",timeZone:list[0].local.date?Intl.DateTimeFormat().resolvedOptions().timeZone:"UTC"}).format(d)}catch{}h.textContent=heading;container.appendChild(h);const grid=document.createElement("div");grid.className="slots";for(const slot of list){const b=document.createElement("button");b.type="button";b.className="slot";b.textContent=slot.local.time;b.setAttribute("aria-label",slot.local.label);b.addEventListener("click",()=>onPick(slot,b));grid.appendChild(b)}container.appendChild(grid)}}`;
}

function visitorTimeZone(): string {
  return "Intl.DateTimeFormat().resolvedOptions().timeZone||UTC";
}

export function bookingPageHtml(tokenRaw: string, hostName: string): string {
  const token = JSON.stringify(tokenRaw);
  const body = `<div class="card"><p class="muted">Book a meeting with</p><h1>${escapeHtml(hostName)}</h1><p class="muted">Times are shown in your own timezone. Pick a slot, then add your details. The slot is held for 10 minutes while you finish.</p></div>
<div class="card"><h2>Choose a time</h2><div id="error" class="error hidden" role="alert"></div><div id="slots" class="slot-list"><p class="muted">Loading free times...</p></div></div>
<div class="card hidden" id="details-card"><h2>Your details</h2><p class="muted" id="held-label"></p><form id="details-form"><label for="name">Name</label><input id="name" name="name" autocomplete="name" required maxlength="120"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="320"><label for="company">Company</label><input id="company" name="company" autocomplete="organization" required maxlength="120"><label for="note">Note (optional)</label><textarea id="note" name="note" maxlength="2000"></textarea><div id="form-error" class="error hidden" role="alert"></div><button class="primary" id="confirm" type="submit" style="margin-top:.9rem">Confirm booking</button></form></div>
<div class="card hidden" id="done-card"><div class="success" id="done-text"></div><p class="muted">Check your email for the confirmation and the cancel or reschedule links.</p></div>`;
  const script = `${configureScript()}
const TOKEN=${token};
const tz=${visitorTimeZone()};
const errorEl=document.getElementById("error");
const slotsEl=document.getElementById("slots");
const form=document.getElementById("details-form");
const detailsCard=document.getElementById("details-card");
const formError=document.getElementById("form-error");
const heldLabel=document.getElementById("held-label");
let hold=null;let confirmed=false;
function releaseHold(){if(!hold||confirmed)return;const data=JSON.stringify({holdId:hold.holdId,holdToken:hold.holdToken});try{navigator.sendBeacon("/api/public/booking/"+encodeURIComponent(TOKEN)+"/hold/release",new Blob([data],{type:"application/json"}))}catch{}hold=null}
window.addEventListener("pagehide",releaseHold);
async function loadSlots(){hideError(errorEl);slotsEl.innerHTML="";try{const data=await api("/api/public/booking/"+encodeURIComponent(TOKEN)+"/slots?tz="+encodeURIComponent(tz));renderSlots(slotsEl,data.slots,async(slot)=>{hideError(errorEl);try{hold=await api("/api/public/booking/"+encodeURIComponent(TOKEN)+"/hold",{method:"POST",body:JSON.stringify({slotStart:slot.start})});heldLabel.textContent="Held: "+slot.local.label+" ("+tz+")";detailsCard.classList.remove("hidden");detailsCard.scrollIntoView({behavior:"smooth",block:"start"});const name=document.getElementById("name");if(name)name.focus()}catch(err){showError(errorEl,err.message);await loadSlots()}})}catch(err){showError(errorEl,err.message)}}
form.addEventListener("submit",async(event)=>{event.preventDefault();hideError(formError);if(!hold){showError(formError,"Pick a time again.");return}const button=document.getElementById("confirm");button.disabled=true;try{const result=await api("/api/public/booking/"+encodeURIComponent(TOKEN)+"/confirm",{method:"POST",body:JSON.stringify({holdId:hold.holdId,holdToken:hold.holdToken,name:document.getElementById("name").value,email:document.getElementById("email").value,company:document.getElementById("company").value,note:document.getElementById("note").value})});confirmed=true;detailsCard.classList.add("hidden");document.getElementById("slots").parentElement.classList.add("hidden");document.getElementById("done-card").classList.remove("hidden");document.getElementById("done-text").textContent="Your meeting is booked for "+new Date(result.booking.start).toLocaleString(undefined,{timeZone:tz})+".";}catch(err){showError(formError,err.message);if(err.status===409||err.status===404){hold=null;detailsCard.classList.add("hidden");await loadSlots()}}finally{button.disabled=false}});
loadSlots();`;
  return pageShell(`Book with ${hostName}`, body, script);
}

export function cancelPageHtml(
  tokenRaw: string,
  info: ReturnType<BookingManager["publicCancelInfo"]>,
): string {
  const token = JSON.stringify(tokenRaw);
  const already = info.status === "cancelled";
  const body = `<div class="card"><p class="muted">Cancel meeting with</p><h1>${escapeHtml(info.hostName)}</h1><p><strong>${escapeHtml(info.label)}</strong></p><p class="muted">Booked by ${escapeHtml(info.name)}</p></div>
<div class="card" id="cancel-card"${already ? " hidden" : ""}><h2>Cancel this meeting?</h2><p class="muted">The slot will be released. Tell the host why (optional).</p><form id="cancel-form"><label for="reason">Reason</label><textarea id="reason" name="reason" maxlength="500" placeholder="What changed?"></textarea><div id="error" class="error hidden" role="alert"></div><button class="primary" type="submit" style="margin-top:.9rem">Cancel meeting</button></form></div>
<div class="card"><div id="done" class="success"${already ? "" : " hidden"}>${already ? "This meeting was cancelled." : ""}</div></div>`;
  const script = `${configureScript()}
const TOKEN=${token};
const form=document.getElementById("cancel-form");
const errorEl=document.getElementById("error");
if(form){form.addEventListener("submit",async(event)=>{event.preventDefault();hideError(errorEl);const button=form.querySelector("button");button.disabled=true;try{await api("/api/public/booking/cancel/"+encodeURIComponent(TOKEN),{method:"POST",body:JSON.stringify({reason:document.getElementById("reason").value})});document.getElementById("cancel-card").classList.add("hidden");const done=document.getElementById("done");done.textContent="This meeting was cancelled.";done.classList.remove("hidden");}catch(err){showError(errorEl,err.message)}finally{button.disabled=false}})}`;
  return pageShell(`Cancel meeting with ${info.hostName}`, body, script);
}

export function reschedulePageHtml(
  tokenRaw: string,
  info: Awaited<ReturnType<BookingManager["rescheduleInfo"]>>,
): string {
  const token = JSON.stringify(tokenRaw);
  const body = `<div class="card"><p class="muted">Reschedule meeting with</p><h1>${escapeHtml(info.booking.hostName)}</h1><p class="muted">Current time: <strong>${escapeHtml(info.booking.label)}</strong> (${escapeHtml(info.booking.timeZone)})</p><p class="muted">Times are shown in your own timezone. Pick a new slot.</p></div>
<div class="card"><div id="error" class="error hidden" role="alert"></div><div id="slots" class="slot-list"><p class="muted">Loading free times...</p></div></div>
<div class="card hidden" id="done-card"><div class="success" id="done-text"></div><p class="muted">A new confirmation email is on its way.</p></div>`;
  const script = `${configureScript()}
const TOKEN=${token};
const tz=${visitorTimeZone()};
const errorEl=document.getElementById("error");
const slotsEl=document.getElementById("slots");
async function loadSlots(){hideError(errorEl);slotsEl.innerHTML="";try{const data=await api("/api/public/booking/reschedule/"+encodeURIComponent(TOKEN)+"?"+new URLSearchParams({tz}));renderSlots(slotsEl,data.slots,async(slot,button)=>{hideError(errorEl);button.disabled=true;try{const result=await api("/api/public/booking/reschedule/"+encodeURIComponent(TOKEN),{method:"POST",body:JSON.stringify({slotStart:slot.start})});document.getElementById("slots").parentElement.classList.add("hidden");document.getElementById("done-card").classList.remove("hidden");document.getElementById("done-text").textContent="Your meeting moved to "+new Date(result.booking.start).toLocaleString(undefined,{timeZone:tz})+".";}catch(err){showError(errorEl,err.message);await loadSlots()}})}catch(err){showError(errorEl,err.message)}}
loadSlots();`;
  return pageShell(
    `Reschedule meeting with ${info.booking.hostName}`,
    body,
    script,
  );
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 32 * 1024,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer =
      typeof chunk === "string"
        ? Buffer.from(chunk)
        : chunk instanceof Uint8Array
          ? Buffer.from(chunk)
          : Buffer.alloc(0);
    size += buffer.length;
    if (size > maxBytes)
      throw new BookingError(413, "The submission is too large.");
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new BookingError(400, "Send a JSON object.");
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(JSON.stringify(payload));
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'",
  });
  res.end(html);
}

/** Public booking routes: no sign-in, token only, and no workspace or rights from the request. */
export function createBookingPublicHandler(deps: {
  booking(): BookingManager | null;
}): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  return async (req, res, url) => {
    const path = url.pathname;
    const method = req.method ?? "GET";
    const isPublic =
      path.startsWith("/book/") ||
      path.startsWith("/booking/") ||
      path.startsWith("/api/public/booking/");
    if (!isPublic) return false;
    const manager = deps.booking();
    const publicFailure = (error: unknown): void => {
      const status = (error as { status?: number }).status ?? 500;
      // Gate-off and missing tokens look the same to a visitor.
      const safeStatus =
        status === 403 &&
        error instanceof BookingError &&
        /add-on is off/i.test(error.message)
          ? 404
          : status;
      if (path.startsWith("/api/")) {
        sendJson(res, safeStatus, {
          error:
            safeStatus === 404
              ? "Booking page not found."
              : error instanceof Error
                ? error.message
                : "The booking request failed.",
        });
      } else {
        sendHtml(
          res,
          safeStatus,
          pageShell(
            "Booking",
            `<div class="card"><h1>Booking unavailable</h1><p>${safeStatus === 404 ? "This booking link is not available." : "Something went wrong. Try again."}</p></div>`,
          ),
        );
      }
    };
    if (!manager) {
      if (path.startsWith("/api/"))
        sendJson(res, 503, { error: "Booking is not available yet." });
      else
        sendHtml(
          res,
          503,
          pageShell(
            "Booking",
            `<div class="card"><h1>Booking unavailable</h1><p>Try again soon.</p></div>`,
          ),
        );
      return true;
    }
    try {
      if (path.startsWith("/book/")) {
        if (method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const tokenRaw = decodeURIComponent(path.slice("/book/".length));
        const info = manager.publicInfo(tokenRaw);
        sendHtml(res, 200, bookingPageHtml(tokenRaw, info.hostName));
        return true;
      }
      if (path.startsWith("/booking/cancel/")) {
        if (method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const tokenRaw = decodeURIComponent(
          path.slice("/booking/cancel/".length),
        );
        sendHtml(
          res,
          200,
          cancelPageHtml(tokenRaw, manager.publicCancelInfo(tokenRaw)),
        );
        return true;
      }
      if (path.startsWith("/booking/reschedule/")) {
        if (method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const tokenRaw = decodeURIComponent(
          path.slice("/booking/reschedule/".length),
        );
        const info = await manager.rescheduleInfo(tokenRaw, {});
        sendHtml(res, 200, reschedulePageHtml(tokenRaw, info));
        return true;
      }
      const rest = path.slice("/api/public/booking/".length).split("/");
      if (path.startsWith("/api/public/booking/cancel/")) {
        if (method !== "POST") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const tokenRaw = decodeURIComponent(
          path.slice("/api/public/booking/cancel/".length),
        );
        const payload = await readJsonBody(req);
        const result = await manager.cancelBooking(tokenRaw, payload.reason);
        sendJson(res, 200, {
          ok: true,
          booking: {
            status: result.booking.status,
            start: result.booking.start,
            cancelledAt: result.booking.cancelledAt,
            cancelReason: result.booking.cancelReason,
          },
        });
        return true;
      }
      if (path.startsWith("/api/public/booking/reschedule/")) {
        const tokenRaw = decodeURIComponent(
          path.slice("/api/public/booking/reschedule/".length),
        );
        if (method === "GET") {
          const info = await manager.rescheduleInfo(tokenRaw, {
            tz: url.searchParams.get("tz") ?? undefined,
            from: url.searchParams.get("from") ?? undefined,
            to: url.searchParams.get("to") ?? undefined,
          });
          sendJson(res, 200, info);
          return true;
        }
        if (method === "POST") {
          const payload = await readJsonBody(req);
          const result = await manager.rescheduleBooking(
            tokenRaw,
            payload.slotStart,
          );
          sendJson(res, 200, {
            ok: true,
            booking: {
              id: result.booking.id,
              start: result.booking.start,
              end: result.booking.end,
              timeZone: result.booking.timeZone,
            },
            confirmation: {
              sent: result.confirmation.sent,
              ...(result.confirmation.reason
                ? { reason: result.confirmation.reason }
                : {}),
            },
          });
          return true;
        }
        sendJson(res, 405, { error: "Method not allowed." });
        return true;
      }
      const linkToken = rest[0] ? decodeURIComponent(rest[0]) : "";
      const action = rest[1] ?? "";
      if (!linkToken) {
        sendJson(res, 404, { error: "Booking page not found." });
        return true;
      }
      if (action === "" && method === "GET") {
        const info = manager.publicInfo(linkToken);
        sendJson(res, 200, info);
        return true;
      }
      if (action === "slots" && method === "GET") {
        const slots = await manager.publicSlots(linkToken, {
          tz: url.searchParams.get("tz") ?? undefined,
          from: url.searchParams.get("from") ?? undefined,
          to: url.searchParams.get("to") ?? undefined,
        });
        sendJson(res, 200, slots);
        return true;
      }
      if (action === "hold" && rest[2] === "release" && method === "POST") {
        const payload = await readJsonBody(req);
        sendJson(
          res,
          200,
          manager.releaseHold(linkToken, payload.holdId, payload.holdToken),
        );
        return true;
      }
      if (action === "hold" && method === "POST") {
        const payload = await readJsonBody(req);
        sendJson(
          res,
          200,
          await manager.createHold(linkToken, payload.slotStart),
        );
        return true;
      }
      if (action === "confirm" && method === "POST") {
        const payload = await readJsonBody(req);
        const result = await manager.confirmBooking(linkToken, payload);
        sendJson(res, 200, {
          ok: true,
          booking: {
            id: result.booking.id,
            start: result.booking.start,
            end: result.booking.end,
            timeZone: result.booking.timeZone,
          },
          cancelUrl: result.cancelUrl,
          rescheduleUrl: result.rescheduleUrl,
          confirmation: {
            sent: result.confirmation.sent,
            ...(result.confirmation.reason
              ? { reason: result.confirmation.reason }
              : {}),
          },
        });
        return true;
      }
      sendJson(res, 404, { error: "Booking route not found." });
      return true;
    } catch (error) {
      publicFailure(error);
      return true;
    }
  };
}
