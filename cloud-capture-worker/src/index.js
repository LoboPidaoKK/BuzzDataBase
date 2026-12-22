import { launch } from "@cloudflare/playwright";

const MAX_ITEMS = 2000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ORIGIN = "https://lobopidaokk.github.io";

function response(request, env, body, status = 200) {
  const origin = request.headers.get("Origin");
  return Response.json(body, {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin === ORIGIN ? ORIGIN : "null",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }
  });
}

function authorized(request, env) {
  const got = request.headers.get("Authorization") || "";
  const want = "Bearer " + (env.API_KEY || "");
  if (!env.API_KEY || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

const RESTRICTED = /\b(porn|porno|pornografia|xxx|onlyfans|sexy|nude|naked|hentai|erotic|sexual|nsfw|adult|explicit|casino|cassino|aposta|apostas|bet|betting|sportsbook|gambling|arma|armas|firearm|firearms|gun|guns|weapon|weapons|rifle|pistol|shotgun|knife|knives|switchblade|taser|grenade|explosive|explosives|dynamite|bomb|municao|ammunition|cocaine|cocaina|heroin|heroina|methamphetamine|metanfetamina|marijuana|maconha|cannabis|drug|drugs|drogas|vape|vaping|nicotine|nicotina)\b/i;

function safeUrl(raw, title = "") {
  const normalized = (String(title || "") + " " + String(raw || "")).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (RESTRICTED.test(normalized)) return false;
  try {
    const u = new URL(String(raw || ""));
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname || u.username || u.password) return false;
    const h = u.hostname.toLowerCase().replace(/\.$/, "");
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan") || h.endsWith(".home")) return false;
    const ip = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ip) {
      const [a,b,c,d] = ip.slice(1).map(Number);
      if ([a,b,c,d].some(n => n > 255) || a === 0 || a === 10 || a === 127 || a >= 224 ||
          (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && (b === 0 || b === 168)) || (a === 100 && b >= 64 && b <= 127) ||
          (a === 198 && (b === 18 || b === 19)) || (a === 203 && b === 0 && c === 113)) return false;
    }
    if (h.includes(":") && (h === "::" || h === "::1" || h.startsWith("fc") || h.startsWith("fd") || /^fe[89ab]/i.test(h) || h.startsWith("ff") || h.startsWith("::ffff:"))) return false;
    if (/(?:^|[?&])(token|access_token|auth|authorization|key|apikey|api_key|session|sessionid|sid|password|pass|secret|signature|sig|code)=/i.test(u.search)) return false;
    return true;
  } catch { return false; }
}
function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

async function updateJob(env, id) {
  const job = await env.DB.prepare("SELECT total,done,failed FROM jobs WHERE id=?").bind(id).first();
  if (!job) return;
  const status = job.done + job.failed >= job.total ? "completed" : "running";
  await env.DB.prepare("UPDATE jobs SET status=?,updated_at=? WHERE id=?")
    .bind(status, new Date().toISOString(), id).run();
}

async function finishItem(env, jobId, itemId, status, objectKey = null, error = null) {
  const result = await env.DB.prepare(
    "UPDATE captures SET status=?,object_key=?,error=?,updated_at=? WHERE job_id=? AND item_id=? AND status='queued'"
  ).bind(status, objectKey, error, new Date().toISOString(), jobId, itemId).run();
  if (result.meta?.changes) {
    const field = status === "done" ? "done" : "failed";
    await env.DB.prepare("UPDATE jobs SET " + field + "=" + field + "+1,updated_at=? WHERE id=?")
      .bind(new Date().toISOString(), jobId).run();
    await updateJob(env, jobId);
  }
}

async function capture(env, browser, item) {
  const { jobId, itemId, title, url } = item;
  if (!safeUrl(url, title)) {
    await finishItem(env, jobId, itemId, "failed", null, "URL pública inválida ou não permitida.");
    return;
  }
  const row = await env.DB.prepare("SELECT status FROM captures WHERE job_id=? AND item_id=?")
    .bind(jobId, itemId).first();
  if (!row || row.status !== "queued") return;

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(25000);
    await page.route("**/*", route => {
      const target = route.request().url();
      if (/^(data|blob|about):/i.test(target)) return route.continue();
      return safeUrl(target) ? route.continue() : route.abort();
    });
    try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: 22000 }); }
    catch (navigationError) { if (page.url() === "about:blank") throw navigationError; }
    await page.waitForTimeout(900);
    const finalUrl = page.url();
    const pageTitle = await page.title().catch(() => "");
    const pageDescription = await page.locator('meta[name="description"]').getAttribute("content").catch(() => "") || "";
    const bodyText = await page.locator("body").innerText({ timeout: 2500 }).catch(() => "");
    const safetyText = (pageTitle + " " + pageDescription + " " + String(bodyText).slice(0, 6000)).normalize("NFD").replace(/[\\u0300-\\u036f]/g, "");
    if (!safeUrl(finalUrl, pageTitle + " " + pageDescription) || RESTRICTED.test(safetyText)) throw new Error("Página não elegível pelas regras de segurança.");
    const image = await page.screenshot({ type: "jpeg", quality: 68, fullPage: false, animations: "disabled" });
    if (!image || image.byteLength < 3000 || image.byteLength > MAX_IMAGE_BYTES) throw new Error("Captura vazia ou acima do limite.");
    const key = "screens/" + jobId + "/" + encodeURIComponent(itemId).replace(/%/g, "_") + ".jpg";
    await env.COVERS.put(key, image, { httpMetadata: { contentType: "image/jpeg", cacheControl: "private, no-store" } });
    await finishItem(env, jobId, itemId, "done", key);
  } finally {
    await context.close();
  }
}

async function api(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    const origin = request.headers.get("Origin");
    return new Response(null, { status: origin === ORIGIN ? 204 : 403, headers: {
      "Access-Control-Allow-Origin": origin === ORIGIN ? ORIGIN : "null",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }});
  }
  if (url.pathname === "/health" && request.method === "GET") return response(request, env, { ok: true, service: "BuzzLinks Cloud Capture" });
  if (!authorized(request, env)) return response(request, env, { error: "Não autorizado." }, 401);

  const parts = url.pathname.split("/").filter(Boolean);
  if (request.method === "POST" && parts.length === 1 && parts[0] === "jobs") {
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.items) || !body.items.length || body.items.length > MAX_ITEMS)
      return response(request, env, { error: "Envie de 1 a 2.000 favoritos." }, 400);
    const items = [...new Map(body.items.filter(x => x && x.id && x.title && safeUrl(x.url, x.title))
      .map(x => [String(x.id).slice(0,120), { id:String(x.id).slice(0,120), title:String(x.title).slice(0,200), url:String(x.url).slice(0,2048) }])).values()];
    if (!items.length) return response(request, env, { error: "Nenhuma URL pública válida." }, 400);
    const jobId = crypto.randomUUID(), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO jobs(id,total,created_at,updated_at) VALUES(?,?,?,?)").bind(jobId,items.length,now,now).run();
    for (let i=0;i<items.length;i+=80) {
      await env.DB.batch(items.slice(i,i+80).map(x => env.DB.prepare(
        "INSERT INTO captures(job_id,item_id,title,url,created_at,updated_at) VALUES(?,?,?,?,?,?)"
      ).bind(jobId,x.id,x.title,x.url,now,now)));
    }
    for (let i=0;i<items.length;i+=50) await env.CAPTURE_QUEUE.sendBatch(items.slice(i,i+50).map(x => ({
      body:{jobId,itemId:x.id,title:x.title,url:x.url}
    })));
    return response(request, env, { ok:true, jobId, total:items.length, status:"queued" }, 202);
  }

  if (request.method === "GET" && parts.length === 2 && parts[0] === "jobs") {
    const job = await env.DB.prepare("SELECT id,total,done,failed,status FROM jobs WHERE id=?").bind(parts[1]).first();
    if (!job) return response(request, env, { error:"Job não encontrado." },404);
    return response(request, env, {...job,pending:job.total-job.done-job.failed,percent:Math.round((job.done+job.failed)*100/job.total)});
  }

  if (request.method === "GET" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "results") {
    const rows = await env.DB.prepare("SELECT seq,item_id,title,url,object_key FROM captures WHERE job_id=? AND status='done' AND delivered_at IS NULL ORDER BY seq LIMIT 2")
      .bind(parts[1]).all();
    const results=[];
    for (const row of rows.results || []) {
      const object=await env.COVERS.get(row.object_key);
      if (!object) continue;
      results.push({seq:row.seq,itemId:row.item_id,title:row.title,url:row.url,imageBase64:base64(new Uint8Array(await object.arrayBuffer()))});
    }
    return response(request,env,{results});
  }

  if (request.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "ack") {
    const body=await request.json().catch(()=>({}));
    const seqs=[...new Set((body.seqs||[]).map(Number).filter(Number.isInteger))].slice(0,2);
    for (const seq of seqs) {
      const row=await env.DB.prepare("SELECT object_key FROM captures WHERE job_id=? AND seq=? AND delivered_at IS NULL").bind(parts[1],seq).first();
      if (!row) continue;
      if (row.object_key) await env.COVERS.delete(row.object_key);
      await env.DB.prepare("UPDATE captures SET delivered_at=?,object_key=NULL,updated_at=? WHERE job_id=? AND seq=?")
        .bind(new Date().toISOString(),new Date().toISOString(),parts[1],seq).run();
    }
    return response(request,env,{ok:true,acknowledged:seqs.length});
  }
  if (request.method === "POST" && parts.length === 3 && parts[0] === "jobs" && parts[2] === "retry") {
    const rows = await env.DB.prepare("SELECT item_id,title,url FROM captures WHERE job_id=? AND status='failed' ORDER BY seq LIMIT 2000").bind(parts[1]).all();
    const items = rows.results || [];
    if (!items.length) return response(request, env, { ok: true, queued: 0 });
    const now = new Date().toISOString();
    for (let i=0; i<items.length; i+=80) {
      await env.DB.batch(items.slice(i,i+80).map(item => env.DB.prepare("UPDATE captures SET status='queued',error=NULL,updated_at=? WHERE job_id=? AND item_id=? AND status='failed'").bind(now, parts[1], item.item_id)));
    }
    await env.DB.prepare("UPDATE jobs SET failed=MAX(0,failed-?),status='running',updated_at=? WHERE id=?").bind(items.length, now, parts[1]).run();
    for (let i=0; i<items.length; i+=50) {
      await env.CAPTURE_QUEUE.sendBatch(items.slice(i,i+50).map(item => ({ body: { jobId: parts[1], itemId: item.item_id, title: item.title, url: item.url } })));
    }
    return response(request, env, { ok: true, queued: items.length });
  }
  if (request.method === "DELETE" && parts.length === 2 && parts[0] === "jobs") {
    const jobId = parts[1];
    const job = await env.DB.prepare("SELECT id FROM jobs WHERE id=?").bind(jobId).first();
    if (!job) return response(request, env, { error: "Job não encontrado." }, 404);
    const objects = await env.DB.prepare("SELECT object_key FROM captures WHERE job_id=? AND object_key IS NOT NULL").bind(jobId).all();
    const keys = (objects.results || []).map(row => row.object_key).filter(Boolean);
    for (let i = 0; i < keys.length; i += 1000) await env.COVERS.delete(keys.slice(i, i + 1000));
    await env.DB.prepare("DELETE FROM captures WHERE job_id=?").bind(jobId).run();
    await env.DB.prepare("DELETE FROM jobs WHERE id=?").bind(jobId).run();
    return response(request, env, { ok: true, deletedObjects: keys.length, deletedJob: true });
  }
  return response(request,env,{error:"Endpoint não encontrado."},404);
}

export default {
  fetch(request,env) { return api(request,env).catch(e=>response(request,env,{error:"Falha interna",detail:String(e.message||e).slice(0,250)},500)); },
  async queue(batch,env) {
    let browser;
    try { browser=await launch(env.BROWSER); }
    catch (e) {
      for (const message of batch.messages) {
        const reason = String(e && e.message || e);
        const delay = /time limit exceeded for today|daily browser limit|browser hours/i.test(reason) ? 86400 : (/429|rate|instance/i.test(reason) ? 25 : 300);
        if (Number(message.attempts || 1) >= 15) {
          await finishItem(env, message.body.jobId, message.body.itemId, "failed", null, reason.slice(0,240));
          message.ack();
        } else message.retry({delaySeconds:delay});
      }
      return;
    }
    try {
      for (const message of batch.messages) {
        try { await capture(env,browser,message.body); message.ack(); }
        catch (e) {
          if (Number(message.attempts||1)>=5) {
            await finishItem(env,message.body.jobId,message.body.itemId,"failed",null,String(e.message||e).slice(0,400));
            message.ack();
          } else message.retry({delaySeconds:Math.min(900,30*Number(message.attempts||1))});
        }
      }
    } finally { await browser.close(); }
  }
};