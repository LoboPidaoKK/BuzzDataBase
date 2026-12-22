import { launch } from "@cloudflare/playwright";

const MAX_ITEMS = 2000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ORIGIN = "https://lobopidaokk.github.io";

function response(request, env, body, status = 200) {
  const origin = request.headers.get("Origin");
  return Response.json(body, {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin === ORIGIN ? ORIGIN : "null",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

function safeUrl(raw) {
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h)) return false;
    if (/(?:^|[?&])(token|access_token|auth|key|apikey|api_key|session|password|secret|signature|sig|code)=/i.test(u.search)) return false;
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
  if (!safeUrl(url)) {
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
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
    await page.waitForTimeout(1200);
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
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": url.origin === ORIGIN ? ORIGIN : "null",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type"
  }});
  if (url.pathname === "/health" && request.method === "GET") return response(request, env, { ok: true, service: "BuzzLinks Cloud Capture" });
  if (!authorized(request, env)) return response(request, env, { error: "Não autorizado." }, 401);

  const parts = url.pathname.split("/").filter(Boolean);
  if (request.method === "POST" && parts.length === 1 && parts[0] === "jobs") {
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.items) || !body.items.length || body.items.length > MAX_ITEMS)
      return response(request, env, { error: "Envie de 1 a 2.000 favoritos." }, 400);
    const items = [...new Map(body.items.filter(x => x && x.id && x.title && safeUrl(x.url))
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
    const rows = await env.DB.prepare("SELECT seq,item_id,title,url,object_key FROM captures WHERE job_id=? AND status='done' AND delivered_at IS NULL ORDER BY seq LIMIT 4")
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
    const seqs=[...new Set((body.seqs||[]).map(Number).filter(Number.isInteger))].slice(0,20);
    for (const seq of seqs) {
      const row=await env.DB.prepare("SELECT object_key FROM captures WHERE job_id=? AND seq=? AND delivered_at IS NULL").bind(parts[1],seq).first();
      if (!row) continue;
      if (row.object_key) await env.COVERS.delete(row.object_key);
      await env.DB.prepare("UPDATE captures SET delivered_at=?,object_key=NULL,updated_at=? WHERE job_id=? AND seq=?")
        .bind(new Date().toISOString(),new Date().toISOString(),parts[1],seq).run();
    }
    return response(request,env,{ok:true,acknowledged:seqs.length});
  }
  return response(request,env,{error:"Endpoint não encontrado."},404);
}

export default {
  fetch(request,env) { return api(request,env).catch(e=>response(request,env,{error:"Falha interna",detail:String(e.message||e).slice(0,250)},500)); },
  async queue(batch,env) {
    let browser;
    try { browser=await launch(env.BROWSER); }
    catch (e) {
      for (const message of batch.messages) message.retry({delaySeconds:3600});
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