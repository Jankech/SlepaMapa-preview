(() => {
  const api=window.SlepaMapaApi;
  if(!api?.isConfigured())return;
  const $=id=>document.getElementById(id);
  let startedAt=0, finishedDuration=0, exerciseId="", exerciseTitle="", mode="find", completed=false, leaderboardSessionPromise=null;
  const number=id=>Number($(id)?.textContent||0);
  const format=s=>{const m=Math.floor(s/60),sec=s%60;return m+":"+String(sec).padStart(2,"0");};
  const compare=(a,b)=>a.errors-b.errors||a.duration_seconds-b.duration_seconds;
  function show(entries,form,message=""){
    let panel=$("leaderboardDialog");
    if(!panel){panel=document.createElement("div");panel.id="leaderboardDialog";panel.style.cssText="position:fixed;inset:0;z-index:1000;background:#102536b8;display:flex;align-items:center;justify-content:center;padding:16px";document.body.appendChild(panel);}
    panel.replaceChildren();
    const card=document.createElement("section");card.style.cssText="width:min(440px,100%);max-height:85dvh;overflow:auto;background:white;border-radius:16px;padding:20px;box-shadow:0 16px 50px #0005;color:#18212b";
    const title=document.createElement("h2");title.textContent="🏆 Žebříček";title.style.margin="0 0 5px";card.appendChild(title);
    const subtitle=document.createElement("p");subtitle.textContent=exerciseTitle+" · "+(mode==="find"?"Najdi položku":"Klikni a pojmenuj");subtitle.style.cssText="font-size:13px;color:#607080;margin:0 0 14px";card.appendChild(subtitle);
    if(message){const notice=document.createElement("p");notice.textContent=message;notice.style.cssText="padding:10px;border-radius:9px;background:#fff4df;color:#76510b;line-height:1.45";card.appendChild(notice);}
    if(form){
      const prompt=document.createElement("p");prompt.textContent="Dostal/a ses do TOP 10! Zadej přezdívku:";card.appendChild(prompt);
      const input=document.createElement("input");input.maxLength=16;input.placeholder="Tvoje jméno (max. 16 znaků)";input.autocomplete="nickname";card.appendChild(input);
      const save=document.createElement("button");save.textContent="Uložit výsledek";save.style.cssText="width:100%;margin-top:8px;padding:11px;border:0;border-radius:9px;background:#174d70;color:white;font-weight:700";save.onclick=async()=>{
        const name=input.value.trim().replace(/\s+/g," ").slice(0,16);if(!name){input.focus();return;}
        save.disabled=true;save.textContent="Ukládám…";
        try{
          const sessionToken=await leaderboardSessionPromise;if(!sessionToken)throw new Error("Leaderboard session unavailable");const data=await api.post("/leaderboard",{name,exercise_id:exerciseId,exercise_title:exerciseTitle,mode,errors:number("errors"),duration_seconds:finishedDuration,session_token:sessionToken});show(data.entries,false);
        }catch(e){save.disabled=false;save.textContent="Zkusit znovu";const msg=document.createElement("p");msg.textContent="Výsledek se nepodařilo uložit. Zkus to znovu.";card.appendChild(msg);}
      };card.appendChild(save);input.focus();
    }else{
      const list=document.createElement("ol");list.style.cssText="padding-left:24px;margin:10px 0";
      entries.forEach((entry,i)=>{const li=document.createElement("li");li.style.cssText="padding:6px 0;border-bottom:1px solid #e8edf1";li.textContent=entry.name+" — "+entry.errors+" chyb · "+format(entry.duration_seconds);list.appendChild(li);});
      if(!entries.length){const empty=document.createElement("p");empty.textContent="Zatím tu nejsou žádné výsledky.";card.appendChild(empty);}else card.appendChild(list);
      const note=document.createElement("p");note.textContent="Řadí se podle počtu chyb, potom podle času.";note.style.cssText="font-size:12px;color:#607080";card.appendChild(note);
    }
    const close=document.createElement("button");close.textContent="Pokračovat";close.style.cssText="width:100%;margin-top:12px;padding:11px;border:0;border-radius:9px;background:#e9eff4;color:#173b57;font-weight:700";close.onclick=()=>panel.remove();card.appendChild(close);
    panel.appendChild(card);
  }
  async function openLeaderboard(){
    const selected=$("exerciseSelect");
    const context=window.__slepaExerciseContext?.()||{};
    exerciseId=context.leaderboardId||context.id||selected?.value||exerciseId;
    exerciseTitle=context.displayTitle||context.title||selected?.selectedOptions?.[0]?.textContent||exerciseTitle||exerciseId;
    mode=$("modeSelect")?.value||mode;
    if(!exerciseId){alert("Nejdřív vyber cvičení.");return;}
    try{
      const url="/leaderboard?exercise_id="+encodeURIComponent(exerciseId)+"&mode="+encodeURIComponent(mode);
      const data=await api.get(url);show(data.entries,false);
    }catch(e){show([],false,"Žebříček je nyní dočasně nedostupný. Cvičení můžeš normálně používat.");}
  }
  async function finish(){
    if(completed||!startedAt||!exerciseId)return;
    completed=true;
    const duration=Math.max(0,Math.round((Date.now()-startedAt)/1000));
    finishedDuration=duration;
    try{
      const url="/leaderboard?exercise_id="+encodeURIComponent(exerciseId)+"&mode="+encodeURIComponent(mode);
      const data=await api.get(url),candidate={errors:number("errors"),duration_seconds:duration};
      const qualifies=data.entries.length<10||compare(candidate,data.entries[data.entries.length-1])<0;
      show(data.entries,qualifies);
    }catch(e){show([],false,"Cvičení bylo dokončeno, ale žebříček není dostupný. Výsledek nebyl ověřen ani uložen.");}
  }
  document.addEventListener("click",event=>{
    const button=event.target.closest("#leaderboardLink");
    if(button){event.preventDefault();openLeaderboard();}
  });
  function startRun(){
    if(startedAt&&!completed)return;
    const context=window.__slepaExerciseContext?.()||{};
    exerciseId=context.leaderboardId||context.id||$("exerciseSelect")?.value||"";
    exerciseTitle=context.displayTitle||context.title||$("exerciseSelect")?.selectedOptions?.[0]?.textContent||exerciseId;
    mode=$("modeSelect")?.value||"find";
    startedAt=Date.now();finishedDuration=0;completed=false;
    leaderboardSessionPromise=api.post("/SlepaMapa-preview/leaderboard/start",{exercise_id:exerciseId,mode}).then(data=>data.session_token).catch(()=>null);
  }
  const exercisePanel=$("exercisePanel");
  if(exercisePanel){
    new MutationObserver(()=>{
      if(!exercisePanel.hidden)startRun();
    }).observe(exercisePanel,{attributes:true,attributeFilter:["hidden"]});
  }
  $("startButton")?.addEventListener("click",()=>setTimeout(startRun,0));
  const count=$("completedCount");
  if(count)new MutationObserver(()=>{
    const m=(count.textContent||"").match(/(\d+)\s*\/\s*(\d+)/);
    if(m&&Number(m[1])>0&&m[1]===m[2])finish();
  }).observe(count,{childList:true,characterData:true,subtree:true});
  const feedback=$("feedback");
  if(feedback)new MutationObserver(()=>{if(/Výborně! Všechny položky/.test(feedback.textContent||""))finish();}).observe(feedback,{childList:true,characterData:true,subtree:true});
  $("reset")?.addEventListener("click",()=>{completed=false;startedAt=Date.now();finishedDuration=0;leaderboardSessionPromise=api.post("/SlepaMapa-preview/leaderboard/start",{exercise_id:exerciseId,mode}).then(data=>data.session_token).catch(()=>null);});
  $("backToSetup")?.addEventListener("click",()=>{startedAt=0;completed=true;});
})();
