export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendDailyReport(env, new Date(controller.scheduledTime)));
  },
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN || "").split(",").map(value => value.trim()).filter(Boolean);
    const headers = { "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : "null", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Admin-Token", "Vary": "Origin" };
    try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (!allowed.includes(origin)) return json({ error: "Origin not allowed" }, 403, headers);
    const url = new URL(request.url);
    const invalidateAdminCache = async name => {
      const cache = globalThis.caches?.default;
      if (!cache) return;
      try {
        await cache.delete(new Request(url.origin + "/__slepamapa_cache/admin/" + name, { method: "GET" }));
      } catch (error) {
        console.warn("Admin cache invalidation failed:", error);
      }
    };
    const publicWrite = request.method === "POST" && ["/feedback", "/issue", "/request", "/session", "/event", "/leaderboard", "/SlepaMapa-preview/leaderboard/start"].includes(url.pathname);
    if (publicWrite) {
      const declaredLength = Number(request.headers.get("Content-Length") || 0);
      if (declaredLength > 65536) return json({ error: "Payload too large" }, 413, headers);
      if (!declaredLength && (await request.clone().arrayBuffer()).byteLength > 65536) return json({ error: "Payload too large" }, 413, headers);
      const rateLimiterAvailable = env.WRITE_RATE_LIMITER && typeof env.WRITE_RATE_LIMITER.limit === "function";
      const rateSecret = env.IP_HASH_SECRET || env.ADMIN_TOKEN;
      if (rateLimiterAvailable && rateSecret) {
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        try {
          const rateKey = await hmacHex(rateSecret, url.pathname + ":" + ip);
          const rate = await env.WRITE_RATE_LIMITER.limit({ key: rateKey });
          if (!rate.success) return json({ error: "Rate limit exceeded" }, 429, { ...headers, "Retry-After": "60" });
        } catch (error) {
          // Fail open so a rate-limiter outage cannot disable feedback and analytics writes.
          console.error("Write rate limiter failed; allowing request:", error);
        }
      } else {
        // Keep writes available if the optional Cloudflare rate-limit binding is not provisioned.
        console.warn("Write rate limiting is not configured; accepting public write without rate limiting.");
      }
    }
    const leaderboardWrite = request.method === "POST" && ["/SlepaMapa-preview/leaderboard/start", "/leaderboard"].includes(url.pathname);
    if (leaderboardWrite) {
      if (!env.LEADERBOARD_RATE_LIMITER || typeof env.LEADERBOARD_RATE_LIMITER.limit !== "function") {
        console.error("Leaderboard rate limiter is not configured.");
        return json({ error: "Leaderboard submissions temporarily unavailable" }, 503, headers);
      }
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      try {
        const rate = await env.LEADERBOARD_RATE_LIMITER.limit({ key: url.pathname + ":" + ip });
        if (!rate.success) return json({ error: "Too many leaderboard requests" }, 429, { ...headers, "Retry-After": "60" });
      } catch (error) {
        console.error("Leaderboard rate limiter failed:", error);
        return json({ error: "Leaderboard submissions temporarily unavailable" }, 503, headers);
      }
    }
    // Expensive read-only administration endpoints are rate limited separately
    // from public writes, so this protection cannot change gameplay or public APIs.
    const adminRead = request.method === "GET" && ["/summary", "/admin/leaderboards"].includes(url.pathname);
    if (adminRead) {
      // Statistics are intentionally public read-only data. Keep the abuse
      // protection when available, but never make the dashboard unavailable
      // because an optional rate-limit binding is missing or temporarily down.
      const limiter = env.ADMIN_READ_RATE_LIMITER;
      if (!limiter || typeof limiter.limit !== "function") {
        console.warn("Admin read rate limiter is unavailable; allowing read-only request.");
      } else {
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        try {
          const rate = await limiter.limit({ key: url.pathname + ":" + ip });
          if (!rate.success) return json({ error: "Admin read rate limit exceeded" }, 429, { ...headers, "Retry-After": "60" });
        } catch (error) {
          console.error("Admin read rate limiter failed; allowing read-only request:", error);
        }
      }
    }
    if (["/feedback", "/issue", "/request"].includes(url.pathname) && request.method === "POST") {
      let b; try { b = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, headers); }
      const message = typeof b?.message === "string" ? b.message.trim() : "";
      const email = typeof b?.email === "string" ? b.email.trim() : "";
      const kind = url.pathname === "/issue" ? "issue" : url.pathname === "/request" ? "request" : "feedback";
      if (!message || message.length > 2000) return json({ error: "Message must contain 1–2000 characters" }, 400, headers);
      if (email.length > 120 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return json({ error: "Invalid email address" }, 400, headers);
      const id = crypto.randomUUID();
      const ip = request.headers.get("CF-Connecting-IP") || "";
      const month = new Date().toISOString().slice(0,7);
      let ip_hash = null;
      if (ip && env.IP_HASH_SECRET) {
        ip_hash = await hmacHex(env.IP_HASH_SECRET, month + ":" + ip);
      }
      const record = {
        id, type: kind, message, email,
        exercise_id: typeof b?.exercise_id === "string" ? b.exercise_id.slice(0,160) : "",
        exercise_title: typeof b?.exercise_title === "string" ? b.exercise_title.slice(0,160) : "",
        mode: ["find","identify"].includes(b?.mode) ? b.mode : "",
        version: typeof b?.version === "string" ? b.version.slice(0,40) : "",
        map_center: b.map_center && Number.isFinite(b?.map_center?.lng) && Number.isFinite(b?.map_center?.lat) ? {lng:b.map_center.lng,lat:b.map_center.lat} : null,
        map_zoom: Number.isFinite(b?.map_zoom) ? Math.max(0,Math.min(24,b.map_zoom)) : null,
        created_at: new Date().toISOString(), ip_hash, ip_hash_month: month
      };
      await env.SESSIONS.put(kind + ":" + id, JSON.stringify(record), {expirationTtl:15552000});
      // Email notification is best-effort: never fail a successfully stored message
      // because the mail provider is unavailable or not configured.
      try {
        await notifyNewMessage(env, record);
      } catch (error) {
        console.error("New-message email notification failed:", error);
      }
      return json({ok:true,id},201,headers);
    }
    if (url.pathname === "/event" && request.method === "POST") {
      let b; try { b = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, headers); }
      const allowedEvents = new Set(["page_view","catalog_search","exercise_open","exercise_started","exercise_completed","exercise_abandoned","map_load_error","region_selected","difficulty_selected"]);
      const eventName = typeof b?.event_name === "string" ? b.event_name : "";
      const sessionId = typeof b?.session_id === "string" && /^[a-f0-9-]{36}$/i.test(b.session_id) ? b.session_id : "";
      const pagePath = typeof b?.page_path === "string" && /^\/[a-zA-Z0-9/_-]{0,180}$/.test(b.page_path) ? b.page_path : "";
      if (!allowedEvents.has(eventName) || !sessionId || !pagePath) return json({ error: "Invalid analytics event" }, 400, headers);
      const exerciseId = typeof b.exercise_id === "string" ? b.exercise_id.slice(0,160) : "";
      const referrerHost = typeof b.referrer_host === "string" && /^[a-z0-9.-]{1,120}$/i.test(b.referrer_host) ? b.referrer_host.toLowerCase() : "";
      const utmSource = typeof b.utm_source === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(b.utm_source) ? b.utm_source : "";
      const queryLength = Number.isInteger(b.query_length) ? Math.max(0, Math.min(120, b.query_length)) : null;
      const ip = request.headers.get("CF-Connecting-IP") || "";
      const month = new Date().toISOString().slice(0,7);
      const ip_hash = ip && env.IP_HASH_SECRET ? await hmacHex(env.IP_HASH_SECRET, month + ":" + ip) : null;
      const created_at = new Date().toISOString();
      const record = { event_name:eventName, session_id:sessionId, page_path:pagePath, exercise_id:exerciseId, referrer_host:referrerHost, utm_source:utmSource, query_length:queryLength, created_at, ip_hash, ip_hash_month:month };
      await env.SESSIONS.put("event:" + created_at.slice(0,10) + ":" + crypto.randomUUID(), JSON.stringify(record), { expirationTtl:7776000 });
      return json({ ok:true }, 202, headers);
    }
    if (url.pathname === "/session" && request.method === "POST") {
      let b; try { b = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, headers); }
      const valid = b && /^[a-f0-9-]{36}$/i.test(b.session_id || "") && typeof b.exercise_id === "string" && b.exercise_id.length <= 160 && typeof b.exercise_title === "string" && b.exercise_title.length <= 160 && ["find","identify"].includes(b.mode) && ["in_progress","completed","abandoned"].includes(b.status) && ["started_at","updated_at"].every(k => typeof b[k] === "string") && ["answered","correct","errors","attempts","duration_seconds"].every(k => Number.isInteger(b[k]) && b[k] >= 0 && b[k] <= 100000);
      if (!valid || b.correct > b.attempts || b.errors > b.attempts) return json({ error: "Invalid session" }, 400, headers);
      const ip = request.headers.get("CF-Connecting-IP") || "";
      const month = new Date().toISOString().slice(0,7);
      let ip_hash = null;
      if (ip && env.IP_HASH_SECRET) {
        ip_hash = await hmacHex(env.IP_HASH_SECRET, month + ":" + ip);
      }
      const record = { session_id:b.session_id, exercise_id:b.exercise_id, exercise_title:b.exercise_title, mode:b.mode, started_at:b.started_at, updated_at:b.updated_at, finished_at:b.status!=="in_progress"?b.updated_at:null, status:b.status, answered:b.answered, correct:b.correct, errors:b.errors, attempts:b.attempts, duration_seconds:b.duration_seconds, ip_hash, ip_hash_month:month };
      await env.SESSIONS.put("session:"+b.session_id, JSON.stringify(record), {expirationTtl:15552000});
      return json({ok:true},200,headers);
    }
    if (url.pathname === "/admin/leaderboards" && request.method === "GET") {
      const cache = globalThis.caches?.default;
      const cacheKey = new Request(url.origin + "/__slepamapa_cache/admin/leaderboards", { method: "GET" });
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) return json(await cached.json(), 200, headers);
        } catch (error) { console.warn("Admin leaderboard cache read failed:", error); }
      }
      const keys=[]; let cursor;
      do {
        const page=await env.SESSIONS.list({prefix:"leaderboard:",cursor,limit:1000});
        for (const key of page.keys) if (key.name.endsWith(":__top10")) keys.push(key.name);
        cursor=page.cursor;
      } while(cursor);
      const values=await getJsonBatch(env.SESSIONS,keys);
      const groups=[];
      for (const key of keys) {
        const match=key.match(/^leaderboard:(.+):(find|identify):__top10$/);
        if(!match)continue;
        let exerciseId;try{exerciseId=decodeURIComponent(match[1]);}catch{continue;}
        const entries=values.get(key);
        if(!Array.isArray(entries)||!entries.length)continue;
        const latest=entries.reduce((stamp,item)=>String(item?.created_at||"")>stamp?String(item.created_at):stamp,"");
        const sample=entries.find(item=>item?.exercise_title);
        groups.push({exercise_id:exerciseId,exercise_title:sample?.exercise_title||exerciseId,mode:match[2],count:entries.length,latest_at:latest});
      }
      groups.sort((a,b)=>String(b.latest_at).localeCompare(String(a.latest_at)));
      const result = { groups };
      if (cache) {
        try {
          await cache.put(cacheKey, new Response(JSON.stringify(result), {
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=30" }
          }));
        } catch (error) { console.warn("Admin leaderboard cache write failed:", error); }
      }
      return json(result,200,headers);
    }
    if (url.pathname === "/leaderboard" && request.method === "GET") {
      const exerciseId=url.searchParams.get("exercise_id")||"", mode=url.searchParams.get("mode")||"";
      if(!exerciseId||exerciseId.length>160||!["find","identify"].includes(mode)) return json({error:"Invalid leaderboard query"},400,headers);
      const prefix="leaderboard:"+encodeURIComponent(exerciseId)+":"+mode+":";
      const indexKey=prefix+"__top10";
      const cache = globalThis.caches?.default;
      const cacheKey = new Request(url.origin + "/__slepamapa_cache/leaderboard/" + encodeURIComponent(exerciseId) + "/" + mode, { method: "GET" });
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) return json(await cached.json(), 200, headers);
        } catch (error) {
          console.warn("Leaderboard cache read failed:", error);
        }
      }
      let entries=await env.SESSIONS.get(indexKey,"json");
      if(!Array.isArray(entries)){
        entries=[]; let cursor;
        do {
          const page=await env.SESSIONS.list({prefix,cursor,limit:1000});
          const names=page.keys.map(key=>key.name).filter(name=>name!==indexKey);
          const values=await getJsonBatch(env.SESSIONS,names);
          for(const name of names){const item=values.get(name);if(item)entries.push(item);}
          cursor=page.cursor;
        } while(cursor);
        entries.sort(compareLeaderboard);
        const stale=entries.slice(10).filter(item=>item?.id);
        entries=entries.slice(0,10);
        await env.SESSIONS.put(indexKey,JSON.stringify(entries),{expirationTtl:15552000});
        await Promise.all(stale.map(item=>env.SESSIONS.delete(prefix+item.id)));
      }
      const result = {entries:entries.slice(0,10)};
      if (cache) {
        try {
          await cache.put(cacheKey, new Response(JSON.stringify(result), {
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=10" }
          }));
        } catch (error) {
          console.warn("Leaderboard cache write failed:", error);
        }
      }
      return json(result,200,headers);
    }
    if (url.pathname === "/SlepaMapa-preview/leaderboard/start" && request.method === "POST") {
      let b; try { b = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, headers); }
      const exerciseId = typeof b?.exercise_id === "string" ? b.exercise_id.trim() : "";
      const mode = b?.mode;
      if (!exerciseId || exerciseId.length > 160 || !["find", "identify"].includes(mode)) {
        return json({ error: "Invalid leaderboard session" }, 400, headers);
      }
      const sessionToken = crypto.randomUUID();
      const startedAt = Date.now();
      await env.SESSIONS.put("leaderboard-session:" + sessionToken, JSON.stringify({
        exercise_id: exerciseId, mode, started_at: startedAt
      }), { expirationTtl: 1800 });
      return json({ session_token: sessionToken }, 201, headers);
    }
    if (url.pathname === "/leaderboard" && request.method === "POST") {
      let b; try { b=await request.json(); } catch { return json({error:"Invalid JSON"},400,headers); }
      const name=typeof b?.name==="string"?b.name.normalize("NFKC").trim().replace(/\s+/g," "):"";
      const safeName=/^[\p{L}\p{N} _.-]{1,16}$/u.test(name);
      const blockedName=/(?:^|[^\p{L}\p{N}])(?:kurva|p[ií]ča|kokot|jebat|fuck|shit|cunt|nigger|hitler|nazi)(?:$|[^\p{L}\p{N}])/iu.test(name);
      const valid=b&&safeName&&!blockedName&&typeof b.exercise_id==="string"&&b.exercise_id.length>0&&b.exercise_id.length<=160&&typeof b.exercise_title==="string"&&b.exercise_title.length<=160&&["find","identify"].includes(b.mode)&&Number.isInteger(b.errors)&&b.errors>=0&&b.errors<=100000&&Number.isInteger(b.duration_seconds)&&b.duration_seconds>=3&&b.duration_seconds<=864000&&typeof b.session_token==="string"&&/^[a-f0-9-]{36}$/i.test(b.session_token);
      if(!valid) return json({error:"Invalid leaderboard entry"},400,headers);
      const sessionKey = "leaderboard-session:" + b.session_token;
      const session = await env.SESSIONS.get(sessionKey, "json");
      if (!session || session.exercise_id !== b.exercise_id || session.mode !== b.mode) {
        return json({error:"Leaderboard session is invalid or expired"},400,headers);
      }
      const elapsedSeconds = Math.floor((Date.now() - Number(session.started_at)) / 1000);
      if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 3 || elapsedSeconds > 21600 ||
          Math.abs(elapsedSeconds - b.duration_seconds) > 20) {
        return json({error:"Leaderboard duration could not be verified"},400,headers);
      }
      await env.SESSIONS.delete(sessionKey);
      const id=crypto.randomUUID(), created_at=new Date().toISOString();
      const entry={id,name,exercise_id:b.exercise_id,exercise_title:b.exercise_title,mode:b.mode,errors:b.errors,duration_seconds:b.duration_seconds,created_at};
      const prefix="leaderboard:"+encodeURIComponent(b.exercise_id)+":"+b.mode+":";
      const indexKey=prefix+"__top10";
      let entries=await env.SESSIONS.get(indexKey,"json");
      if(!Array.isArray(entries)){
        entries=[];let cursor;
        do {
          const page=await env.SESSIONS.list({prefix,cursor,limit:1000});
          const names=page.keys.map(item=>item.name).filter(name=>name!==indexKey);
          const values=await getJsonBatch(env.SESSIONS,names);
          for(const name of names){const value=values.get(name);if(value)entries.push(value);}
          cursor=page.cursor;
        } while(cursor);
        entries.sort(compareLeaderboard);
        const stale=entries.slice(10).filter(item=>item?.id);
        entries=entries.slice(0,10);
        await Promise.all(stale.map(item=>env.SESSIONS.delete(prefix+item.id)));
      }
      if(entries.length>=10&&compareLeaderboard(entry,entries[9])>=0){
        await env.SESSIONS.put(indexKey,JSON.stringify(entries),{expirationTtl:15552000});
        return json({accepted:false,entries},200,headers);
      }
      await env.SESSIONS.put(prefix+id,JSON.stringify(entry),{expirationTtl:15552000});
      const reportDay = dateInAmsterdam(new Date(created_at));
      await env.SESSIONS.put("leaderboard-event:"+reportDay+":"+id, "1", {expirationTtl:15552000});
      entries.push(entry);entries.sort(compareLeaderboard);
      const top=entries.slice(0,10), dropped=entries.slice(10).filter(item=>item?.id);
      await env.SESSIONS.put(indexKey,JSON.stringify(top),{expirationTtl:15552000});
      await Promise.all(dropped.map(item=>env.SESSIONS.delete(prefix+item.id)));
      const cache = globalThis.caches?.default;
      if (cache) {
        const cacheKey = new Request(new URL(request.url).origin + "/__slepamapa_cache/leaderboard/" + encodeURIComponent(b.exercise_id) + "/" + b.mode, { method: "GET" });
        try { await cache.delete(cacheKey); } catch (error) { console.warn("Leaderboard cache invalidation failed:", error); }
      }
      await invalidateAdminCache("leaderboards");
      await invalidateAdminCache("summary");
      return json({accepted:true,entry,entries:top},200,headers);
    }
    if (url.pathname === "/delete" && request.method === "POST") {
      let b; try { b=await request.json(); } catch { return json({error:"Invalid JSON"},400,headers); }
      const exerciseId=typeof b?.exercise_id==="string"?b.exercise_id:"";
      const day=typeof b?.date==="string"?b.date:"";
      const action=b?.action;
      if (action === "delete_entry") {
        if (!env.ADMIN_TOKEN || !constantTimeEqual(request.headers.get("X-Admin-Token") || "", env.ADMIN_TOKEN)) return json({error:"Unauthorized"},401,headers);
        const entryId=typeof b?.entry_id==="string"?b.entry_id:"";
        const mode=b?.mode;
        if (!exerciseId || exerciseId.length>160 || !entryId || entryId.length>64 || !["find","identify"].includes(mode)) return json({error:"Invalid leaderboard entry"},400,headers);
        const prefix="leaderboard:"+encodeURIComponent(exerciseId)+":"+mode+":";
        const indexKey=prefix+"__top10";
        const entries=await env.SESSIONS.get(indexKey,"json");
        if(!Array.isArray(entries)) return json({error:"Leaderboard entry not found"},404,headers);
        const retained=entries.filter(item=>item?.id!==entryId);
        if(retained.length===entries.length) return json({error:"Leaderboard entry not found"},404,headers);
        await env.SESSIONS.delete(prefix+entryId);
        if(retained.length) await env.SESSIONS.put(indexKey,JSON.stringify(retained),{expirationTtl:15552000});
        else await env.SESSIONS.delete(indexKey);
        const removed=entries.find(item=>item?.id===entryId);
        if(removed?.created_at) await env.SESSIONS.delete("leaderboard-event:"+dateInAmsterdam(new Date(removed.created_at))+":"+entryId);
        const cache=globalThis.caches?.default;
        if(cache) {
          const cacheKey=new Request(url.origin+"/__slepamapa_cache/leaderboard/"+encodeURIComponent(exerciseId)+"/"+mode,{method:"GET"});
          try { await cache.delete(cacheKey); } catch(error) { console.warn("Leaderboard cache invalidation failed:",error); }
        }
        await invalidateAdminCache("leaderboards");
        await invalidateAdminCache("summary");
        return json({ok:true,deleted:1},200,headers);
      }
      if (!["preview","delete"].includes(action) || (!exerciseId&&!day) || (exerciseId.length>160) || (day&&!/^\d{4}-\d{2}-\d{2}$/.test(day))) return json({error:"Choose a test or a date"},400,headers);
      if (action === "delete" && (!env.ADMIN_TOKEN || !constantTimeEqual(request.headers.get("X-Admin-Token") || "", env.ADMIN_TOKEN))) return json({error:"Unauthorized"},401,headers);
      const dateParts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Amsterdam",year:"numeric",month:"2-digit",day:"2-digit"});
      const matchesDate=value=>{
        if(!day)return true;
        const d=new Date(value||"");
        if(Number.isNaN(d.getTime()))return false;
        const p=Object.fromEntries(dateParts.formatToParts(d).map(x=>[x.type,x.value]));
        return p.year+"-"+p.month+"-"+p.day===day;
      };
      // Picking an exercise covers all its difficulty and region variants.
      const matchesExercise=id=>!exerciseId||id===exerciseId||baseExerciseId(id)===exerciseId;
      const counts={sessions:0,leaderboard:0,events:0};
      for(const prefix of ["session:","leaderboard:","event:"]){
        let cursor;
        do {
          const page=await env.SESSIONS.list({prefix,cursor,limit:1000});
          const values=await getJsonBatch(env.SESSIONS,page.keys.map(item=>item.name));
          for(const item of page.keys){
            if (prefix === "leaderboard:" && item.name.endsWith(":__top10")) {
              const indexed = values.get(item.name);
              if (action === "delete" && Array.isArray(indexed)) {
                const retained = indexed.filter(value =>
                  !matchesExercise(value.exercise_id) ||
                  (day && !matchesDate(value.created_at))
                );
                if (retained.length !== indexed.length) {
                  if (retained.length) await env.SESSIONS.put(item.name, JSON.stringify(retained), { expirationTtl: 15552000 });
                  else await env.SESSIONS.delete(item.name);
                }
              }
              continue;
            }
            const value=values.get(item.name);
            if(!value)continue;
            if(!matchesExercise(value.exercise_id))continue;
            const stamp=prefix==="session:"?value.started_at:value.created_at;
            if(!matchesDate(stamp))continue;
            counts[prefix==="session:"?"sessions":prefix==="event:"?"events":"leaderboard"]++;
            if(action==="delete")await env.SESSIONS.delete(item.name);
          }
          cursor=page.cursor;
        } while(cursor);
      }
      if (action === "delete") {
        await env.SESSIONS.delete("popular:top:v2");
        await invalidateAdminCache("leaderboards");
        await invalidateAdminCache("summary");
      }
      return json({ok:true,action,...counts},200,headers);
    }
    if (url.pathname === "/popular" && request.method === "GET") {
      // Public: returns only the ranking, never counts or visitor data.
      // Cached in KV so homepage visits do not rescan every session.
      let ids = await env.SESSIONS.get("popular:top:v2", "json");
      if (!Array.isArray(ids)) {
        const since = Date.now() - 30 * 86400000, counts = new Map();
        let cursor;
        do {
          const page = await env.SESSIONS.list({prefix:"session:",cursor,limit:1000});
          const values = await getJsonBatch(env.SESSIONS,page.keys.map(k=>k.name));
          for (const value of values.values()) {
            if (value?.exercise_id && Date.parse(value.started_at) >= since) { const id = baseExerciseId(value.exercise_id); counts.set(id,(counts.get(id)||0)+1); }
          }
          cursor = page.cursor;
        } while (cursor);
        ids = [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,6).map(([id])=>id);
        await env.SESSIONS.put("popular:top:v2",JSON.stringify(ids),{expirationTtl:21600});
      }
      return json({ids},200,headers);
    }
    if (url.pathname === "/summary" && request.method === "GET") {
      const cache = globalThis.caches?.default;
      const cacheKey = new Request(url.origin + "/__slepamapa_cache/admin/summary", { method: "GET" });
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) return json(await cached.json(), 200, headers);
        } catch (error) { console.warn("Admin summary cache read failed:", error); }
      }
      // Read-only statistics are public by the owner's choice; only deletion needs the token.
      // The short-lived edge cache limits repeated full-KV scans.
      const by = new Map(), unique = new Set(), byDay = new Map(), byDayVisitors = new Map(), byDayHour = new Map(), byDayExercises = new Map();
      const currentMonth = new Date().toISOString().slice(0,7);
      const dateParts = new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Amsterdam", year:"numeric", month:"2-digit", day:"2-digit" });
      const hourParts = new Intl.DateTimeFormat("en-GB", { timeZone:"Europe/Amsterdam", hour:"2-digit", hourCycle:"h23" });
      let sessions=0, completed=0, inProgress=0, abandoned=0, durationTotal=0, durationCount=0, cursor;
      do {
        const page=await env.SESSIONS.list({prefix:"session:",cursor,limit:1000});
        const values=await getJsonBatch(env.SESSIONS,page.keys.map(k=>k.name));
        for (const k of page.keys) {
          const v=values.get(k.name); if(!v) continue;
          sessions++; if(v.status==="completed") completed++; else if(v.status==="abandoned") abandoned++; else inProgress++;
          if (Number.isFinite(v.duration_seconds) && v.duration_seconds > 0) { durationTotal += v.duration_seconds; durationCount++; }
          if(v.ip_hash && v.ip_hash_month === currentMonth) unique.add(v.ip_hash);
          const started = new Date(v.started_at);
          if (!Number.isNaN(started.getTime())) {
            const parts = Object.fromEntries(dateParts.formatToParts(started).map(p=>[p.type,p.value]));
            const day = parts.year+"-"+parts.month+"-"+parts.day;
            byDay.set(day,(byDay.get(day)||0)+1);
            if (!byDayExercises.has(day)) byDayExercises.set(day,new Map());
            const dayExercises=byDayExercises.get(day);
            const dayExercise=dayExercises.get(v.exercise_id)||{exercise_id:v.exercise_id,title:v.exercise_title,sessions:0,completed:0,attempts:0,errors:0};
            dayExercise.sessions++;
            if(v.status==="completed")dayExercise.completed++;
            dayExercise.attempts+=Number(v.attempts)||0;
            dayExercise.errors+=Number(v.errors)||0;
            dayExercises.set(v.exercise_id,dayExercise);
            {
              const visitor = v.ip_hash || "unknown";
              if (!byDayVisitors.has(day)) byDayVisitors.set(day,new Map());
              const dailyVisitors=byDayVisitors.get(day);
              dailyVisitors.set(visitor,(dailyVisitors.get(visitor)||0)+1);
              if (!byDayHour.has(day)) byDayHour.set(day,Array.from({length:24},()=>new Map()));
              const hour = Number(hourParts.format(started));
              if (hour>=0 && hour<24) {
                const counts=byDayHour.get(day)[hour];
                counts.set(visitor,(counts.get(visitor)||0)+1);
              }
            }
          }
          const a=by.get(v.exercise_id)||{exercise_id:v.exercise_id,title:v.exercise_title,sessions:0,completed:0,in_progress:0,abandoned:0,attempts:0,correct:0,errors:0};
          a.sessions++; a[v.status==="completed"?"completed":v.status==="abandoned"?"abandoned":"in_progress"]++; a.attempts+=v.attempts; a.correct+=v.correct; a.errors+=v.errors; by.set(v.exercise_id,a);
        }
        cursor=page.cursor;
      } while(cursor);
      const todayParts = Object.fromEntries(dateParts.formatToParts(new Date()).map(p=>[p.type,p.value]));
      const todayUtc = new Date(Date.UTC(Number(todayParts.year),Number(todayParts.month)-1,Number(todayParts.day)));
      const daily = Array.from({length:30},(_,i)=>{
        const date = new Date(todayUtc); date.setUTCDate(date.getUTCDate()-(29-i));
        const key = date.toISOString().slice(0,10);
        const hourlyMaps = byDayHour.get(key)||Array.from({length:24},()=>new Map());
        const toVisitors = map => [...map].map(([id,count])=>({id,count})).sort((a,b)=>a.id.localeCompare(b.id));
        return {date:key,count:byDay.get(key)||0,visitors:toVisitors(byDayVisitors.get(key)||new Map()),hourly:hourlyMaps.map(toVisitors),exercises:[...(byDayExercises.get(key)||new Map()).values()]};
      });
      const eventTotals = Object.create(null), pageCounts = new Map(), eventByDay = new Map();
      let eventCursor = null;
      do {
        const page = await env.SESSIONS.list({prefix:"event:",cursor:eventCursor,limit:1000});
        const values = await getJsonBatch(env.SESSIONS,page.keys.map(k=>k.name));
        for (const key of page.keys) {
          const event = values.get(key.name); if (!event) continue;
          eventTotals[event.event_name] = (eventTotals[event.event_name] || 0) + 1;
          if (event.ip_hash && event.ip_hash_month === currentMonth) unique.add(event.ip_hash);
          const stamp = new Date(event.created_at);
          if (!Number.isNaN(stamp.getTime())) {
            const parts = Object.fromEntries(dateParts.formatToParts(stamp).map(p=>[p.type,p.value]));
            const day = parts.year+"-"+parts.month+"-"+parts.day;
            const daily = eventByDay.get(day) || {date:day,page_views:0,exercise_opens:0,searches:0,completions:0};
            if (event.event_name === "page_view") {
              daily.page_views++;
              const count = pageCounts.get(event.page_path) || {page_path:event.page_path,views:0};
              count.views++; pageCounts.set(event.page_path,count);
            }
            if (event.event_name === "exercise_open") daily.exercise_opens++;
            if (event.event_name === "catalog_search") daily.searches++;
            if (event.event_name === "exercise_completed") daily.completions++;
            eventByDay.set(day,daily);
          }
        }
        eventCursor = page.cursor;
      } while (eventCursor);
      const eventDaily = Array.from({length:30},(_,i)=>{
        const date = new Date(todayUtc); date.setUTCDate(date.getUTCDate()-(29-i));
        const key = date.toISOString().slice(0,10);
        return eventByDay.get(key) || {date:key,page_views:0,exercise_opens:0,searches:0,completions:0};
      });
      const topPages = [...pageCounts.values()].sort((a,b)=>b.views-a.views).slice(0,15);
      const summary = {sessions,completed,in_progress:inProgress,abandoned,average_duration_seconds:durationCount?Math.round(durationTotal/durationCount):0,unique_visitors_monthly:unique.size,exercises:[...by.values()],daily,event_totals:eventTotals,event_daily:eventDaily,top_pages:topPages,time_zone:"Europe/Amsterdam"};
      if (cache) {
        try {
          await cache.put(cacheKey, new Response(JSON.stringify(summary), {
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" }
          }));
        } catch (error) { console.warn("Admin summary cache write failed:", error); }
      }
      return json(summary, 200, headers);
    }
    return json({error:"Not found"},404,headers);
    } catch (error) {
      console.error("SlepáMapa storage/API error:", error);
      return json({ error: "Service temporarily unavailable", retry: true }, 503, headers);
    }
  }
};
function baseExerciseId(id){return String(id??"").split("::")[0];}
function dateInAmsterdam(date){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Amsterdam",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
  const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return values.year+"-"+values.month+"-"+values.day;
}
function shiftIsoDate(day,delta){
  const date=new Date(day+"T12:00:00Z");date.setUTCDate(date.getUTCDate()+delta);return date.toISOString().slice(0,10);
}
async function sendDailyReport(env, scheduledAt){
  const localHour=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Amsterdam",hour:"2-digit",hourCycle:"h23"}).format(scheduledAt));
  if(localHour!==8)return;
  const recipient=typeof env.EMAIL_TO==="string"?env.EMAIL_TO.trim():"";
  if(!env.RESEND_API_KEY||!env.EMAIL_FROM||!recipient){
    console.warn("Daily report skipped: configure RESEND_API_KEY, EMAIL_FROM and EMAIL_TO in Cloudflare Worker variables.");
    return;
  }
  if(!env.SESSIONS||typeof env.SESSIONS.list!=="function"||typeof env.SESSIONS.get!=="function"||typeof env.SESSIONS.put!=="function")throw new Error("SESSIONS KV binding is unavailable");
  const reportDay=shiftIsoDate(dateInAmsterdam(scheduledAt),-1);
  const marker="daily-report-sent:"+reportDay;
  if(await env.SESSIONS.get(marker))return;
  const sessionsByExercise=new Map();
  let sessions=0,completed=0,abandoned=0,inProgress=0,cursor;
  do{
    const page=await env.SESSIONS.list({prefix:"session:",cursor,limit:1000});
    const values=await getJsonBatch(env.SESSIONS,page.keys.map(key=>key.name));
    for(const key of page.keys){
      const record=values.get(key.name);if(!record)continue;
      const started=new Date(record.started_at||"");
      if(Number.isNaN(started.getTime())||dateInAmsterdam(started)!==reportDay)continue;
      sessions++;
      if(record.status==="completed")completed++;else if(record.status==="abandoned")abandoned++;else inProgress++;
      const id=record.exercise_id||"unknown";
      const item=sessionsByExercise.get(id)||{title:record.exercise_title||id,sessions:0,completed:0};
      item.sessions++;if(record.status==="completed")item.completed++;
      sessionsByExercise.set(id,item);
    }
    cursor=page.cursor;
  }while(cursor);
  const leaderboardPrefix="leaderboard-event:"+reportDay+":";
  let leaderboardNew=0;cursor=undefined;
  do{
    const page=await env.SESSIONS.list({prefix:leaderboardPrefix,cursor,limit:1000});
    leaderboardNew+=page.keys.length;cursor=page.cursor;
  }while(cursor);
  let leaderboardStored=0;cursor=undefined;
  do{
    const page=await env.SESSIONS.list({prefix:"leaderboard:",cursor,limit:1000});
    const indexKeys=page.keys.map(key=>key.name).filter(name=>name.endsWith(":__top10"));
    const values=await getJsonBatch(env.SESSIONS,indexKeys);
    for(const key of indexKeys){const entries=values.get(key);if(Array.isArray(entries))leaderboardStored+=entries.length;}
    cursor=page.cursor;
  }while(cursor);
  const rows=[...sessionsByExercise.values()].sort((a,b)=>b.sessions-a.sessions)
    .map(item=>`<tr><td>${escapeEmailHtml(item.title)}</td><td>${item.sessions}</td><td>${item.completed}</td></tr>`).join("");
  const html=`<h2>Denní souhrn SlepéMapy</h2><p>Datum: <strong>${reportDay}</strong> (Europe/Amsterdam)</p>
  <table border="1" cellpadding="6" cellspacing="0"><tr><th>Relace zahájené</th><th>Dokončené</th><th>Nedokončené</th><th>Opuštěné</th></tr><tr><td>${sessions}</td><td>${completed}</td><td>${inProgress}</td><td>${abandoned}</td></tr></table>
  <h3>Cvičení</h3><table border="1" cellpadding="6" cellspacing="0"><tr><th>Cvičení</th><th>Relace</th><th>Dokončené</th></tr>${rows||'<tr><td colspan="3">Žádné relace</td></tr>'}</table>
  <h3>Žebříček</h3><p>Nové přijaté výsledky včera: <strong>${leaderboardNew}</strong><br>Aktuálně uložené TOP 10 záznamy: <strong>${leaderboardStored}</strong></p>
  <p style="color:#666">Poznámka: počet nových výsledků zahrnuje všechna přijatá zařazení do žebříčku, i když později vypadla z TOP 10.</p>`;
  const textBody=[
    "Denní souhrn SlepéMapy",`Datum: ${reportDay} (Europe/Amsterdam)`,"",
    `Relace zahájené: ${sessions}`,`Dokončené: ${completed}`,`Nedokončené: ${inProgress}`,`Opuštěné: ${abandoned}`,"",
    "Cvičení:",...[...sessionsByExercise.values()].sort((a,b)=>b.sessions-a.sessions).map(item=>`- ${item.title}: ${item.sessions} relací, ${item.completed} dokončených`),"",
    `Nové přijaté výsledky žebříčku: ${leaderboardNew}`,`Aktuálně uložené TOP 10 záznamy: ${leaderboardStored}`,
    "Nové výsledky zahrnují i záznamy, které později vypadly z TOP 10."
  ].join("\n");
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",headers:{"Authorization":`Bearer ${env.RESEND_API_KEY}`,"Content-Type":"application/json"},
    body:JSON.stringify({from:env.EMAIL_FROM,to:[recipient],subject:`SlepáMapa – denní souhrn ${reportDay}`,html,text:textBody})
  });
  if(!response.ok){const detail=await response.text();throw new Error(`Daily report email failed: Resend API ${response.status}: ${detail.slice(0,500)}`);}
  await env.SESSIONS.put(marker,new Date().toISOString(),{expirationTtl:15552000});
}
function escapeEmailHtml(value){
  return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}

function json(data,status,headers){return new Response(JSON.stringify(data),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
function compareLeaderboard(a,b){return a.errors-b.errors||a.duration_seconds-b.duration_seconds||String(a.created_at||"").localeCompare(String(b.created_at||""));}
async function getJsonBatch(namespace,keys){
  const values=new Map();
  for(let offset=0;offset<keys.length;offset+=100){
    const batch=await namespace.get(keys.slice(offset,offset+100),"json");
    for(const [key,value] of batch)values.set(key,value);
  }
  return values;
}
async function hmacHex(secret,message){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(String(secret)),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(String(message)));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function constantTimeEqual(left,right){
  const a=new TextEncoder().encode(String(left)),b=new TextEncoder().encode(String(right));
  let difference=a.length^b.length; const length=Math.max(a.length,b.length);
  for(let i=0;i<length;i++)difference|=(a[i]||0)^(b[i]||0);
  return difference===0;
}

async function notifyNewMessage(env, record) {
  const recipient = typeof env.EMAIL_TO === "string" ? env.EMAIL_TO.trim() : "";
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !recipient) {
    console.warn("Email notification skipped: configure RESEND_API_KEY, EMAIL_FROM and EMAIL_TO in Cloudflare Worker variables.");
    return;
  }
  const typeLabels = { feedback: "Zpětná vazba", issue: "Nahlášení chyby", request: "Návrh" };
  const details = [
    ["Typ", typeLabels[record.type] || record.type],
    ["Čas", record.created_at],
    ["Cvičení", record.exercise_title || record.exercise_id || "Neuvedeno"],
    ["Režim", record.mode || "Neuvedeno"],
    ["Verze", record.version || "Neuvedeno"],
    ...(record.email ? [["Kontaktní e-mail", record.email]] : []),
    ["ID", record.id]
  ];
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
  const html = `<h2>Nová zpráva ze SlepaMapa</h2><table>${details.map(([label,value]) => `<tr><th align="left">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join("")}</table><h3>Zpráva</h3><p style="white-space:pre-wrap">${escapeHtml(record.message)}</p>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [recipient],
      subject: `SlepáMapa – nová zpráva: ${typeLabels[record.type] || record.type}`,
      ...(record.email ? { reply_to: record.email } : {}),
      html,
      text: [
        "Nová zpráva ze SlepaMapa",
        ...details.map(([label,value]) => `${label}: ${value}`),
        "",
        "Zpráva:",
        record.message
      ].join("\\n")
    })
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Resend API ${response.status}: ${errorText.slice(0,500)}`);
  }
}
