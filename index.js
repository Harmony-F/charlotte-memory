import {fresh,clock,syncRows,sourceKey,invalidate,estimate,prepareNext,total,plan,limits,timeLine,renderView,measure,brief,card,isValid,inferDates,parseJSONL,defaults,expressionHint} from './engine.js';
import {Index,analyze,selectMemories} from './search.js';
import {getStore,nextJob,finishJob} from './journal.js';
import {mount} from './panel.js';

const context=()=>globalThis.SillyTavern?.getContext();
const db=getStore();
let current=null, ui, activeLoad, pendingRequest, runningJob, serial=0, lastTyping=0;
const warn=s=>globalThis.toastr?.warning(s,'记忆手帐',{preventDuplicates:true});
function identity(ctx){
    if(!ctx||ctx.groupId!=null&&ctx.groupId!==''||!ctx.chatId)return '';
    const acct=ctx.accountStorage;
    let uid=acct?.getItem?.('charlotteMemoryUser');
    if(!uid&&acct?.setItem){uid=crypto.randomUUID();acct.setItem('charlotteMemoryUser',uid);}
    return JSON.stringify([uid||'local',ctx.characters?.[ctx.characterId]?.avatar||ctx.name2,ctx.chatId]);
}
function source(ctx=context()){
    return ctx.chat.filter(m=>!m.is_system);
}
function report(e){const text='记忆手帐 · '+(e?.message||e);console.warn(text);if(current)current.error=text;ui?.refresh();}
async function persist(session){
    if(session.closed)return;
    try{await db.save(session.key,session.state);}catch(e){report(e);warn('无法保存记忆，请先导出备份');}
}
function stopJob(){runningJob?.controller.abort();clearTimeout(current?.timer);}
function close(){
    if(!current)return;
    stopJob();current.closed=true;current.worker?.terminate();current=null;pendingRequest=null;
}
function fallbackIndex(s){
    if(s.fallback)return;
    s.worker?.terminate();s.worker=null;s.ready=0;s.fallback=new Index();
    let pos=0;
    const build=()=>{
        if(s.closed)return;
        const end=Math.min(s.rows.length,pos+180);
        s.fallback.update(s.rows.slice(0,end),pos);
        pos=end;
        if(pos<s.rows.length)setTimeout(build,2);
        else{s.ready=pos;ui?.refresh();}
    };
    setTimeout(build,0);
}
function sync(s,messages=source(),temporary=false){
    const old=s.rows?.length||0;
    const {change,rows}=syncRows(s,messages);
    const st=s.state, stable=st.ids||[];
    const min=Math.min(stable.length,rows.length);
    let altered=stable.length>rows.length?min:Infinity;
    for(let i=0;i<min;i++)if(stable[i]!==rows[i].id){altered=i;break;}
    if(altered!==Infinity){
        invalidate(st,altered);
        s.lastInfo='第 '+(altered+1)+' 条起有变动，已撤销受影响的快照与记忆';
        s.prev=[];
    }
    st.ids=rows.map(r=>r.id);
    if(change<rows.length||old!==rows.length){
        const from=Math.min(change,old);
        if(s.worker){
            if(from<old)s.ready=Math.min(s.ready,from);
            s.worker.postMessage({type:'sync',from,tail:rows.slice(from).map(r=>({t:r.t,u:r.u,id:r.id}))});
        }else if(!s.fallback)fallbackIndex(s);
        else if(s.ready){s.fallback.update(rows,from);s.ready=rows.length;}
    }
    if(st.cursor!=null&&st.cursor>rows.length)st.startAt=st.cursor=rows.length;
    if(!temporary && altered!==Infinity)void persist(s);
    return rows;
}
async function load(){
    const ctx=context(),key=identity(ctx);
    if(!key){close();ui?.refresh();return null;}
    if(current?.key===key)return current;
    if(activeLoad?.key===key)return activeLoad.p;
    close();
    const p=(async()=>{
        const state=await db.load(key)||fresh();
        if(identity(context())!==key)return null;
        state.opts={...defaults,...state.opts};
        const s={key,state,rows:[],ready:0,requests:new Map(),prev:[],overhead:0,error:'',lastInfo:'',closed:false};
        current=s;
        try{
            s.worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
            s.worker.onmessage=({data})=>{
                if(data.type==='ready'){const warm=s.ready>0;s.ready=data.length;if(!warm)ui?.refresh();}
                else s.requests.get(data.id)?.(data.result);
            };
            s.worker.onerror=e=>{e.preventDefault();fallbackIndex(s);};
        }catch{fallbackIndex(s);}
        sync(s);ui?.refresh();schedule(s);
        return s;
    })();
    activeLoad={key,p};
    try{return await p;}finally{if(activeLoad?.p===p)activeLoad=null;}
}
async function find(s,q,cut,prev,wait=100) {
    if(s.fallback&&s.ready)return s.fallback.find(q,cut,{previous:prev,suppressed:s.state.suppressed});
    const id=++serial;
    const missed={best:[],intent:analyze(q,prev),deadline:true};
    if(!s.worker)return missed;
    return new Promise(resolve=>{
        function done(r){clearTimeout(timer);s.requests.delete(id);resolve(r);}
        const timer=setTimeout(()=>done(missed),wait);
        s.requests.set(id,done);
        s.worker.postMessage({type:'query',query:q,id,cut,previous:prev,suppressed:s.state.suppressed});
    });
}
async function before(chat,contextSize,abort,type){
    if(!['normal','swipe','continue','regenerate','',undefined,null].includes(type))return;
    const ctx=context();
    if(!identity(ctx)||ctx.mainApi!=='openai')return;
    stopJob();
    const s=await load();
    if(!s||!s.state.opts.enabled||s.key!==identity(context()))return;
    if(!s.ready&&s.rows.length>500)s.lastInfo='首次建立索引中，检索超时时仅使用记忆卡';
    const st=s.state;
    if(!Array.isArray(chat)||!chat.length)return;
    const original=source(ctx);
    if(type==='swipe'&&!original.at(-1)?.is_user)original.pop();
    const same=original.length===chat.length&&chat.every((r,i)=>!!r.is_user===!!original[i].is_user&&(r.original_mes??r.mes)===original[i].mes);
    if(!same||chat.some(m=>m.extra?.tool_invocations?.length)){
        s.error='历史与酒馆不一致（工具调用或其他扩展改写）。已暂停本轮，请检查扩展或暂停接管。';ui?.refresh();warn(s.error);abort(true);return;
    }
    const rows=sync(s,chat,true),pos=rows.length-1,last=rows[pos];
    const now=Date.now(),t0=performance.now(),L=limits(st.opts,contextSize,s.overhead,ctx.chatCompletionSettings,last.tokens);
    pendingRequest=null;
    s.trace=null;
    s.budget={L,original:estimate(last.t),processed:last.tokens,media:last.media};
    if(s.error===s.sendError)s.error='';
    if(st.active){
        // Replacing a turn must not duplicate that turn's transient memory.
        st.active.injections=st.active.injections.filter(e=>e.pos<pos||(!last.u&&e.pos===pos));
    }
    const {v,why,room}=plan(st,rows,L,now);
    const prev=rows.slice(-5,-1).filter(r=>r.u).map(r=>r.t).join(' ').slice(-350);
    let hit={items:[],reasons:[],top:[]},style='';
    if(last.u){
        const raw=await find(s,last.t,v.start,prev);
        if(s.closed||identity(context())!==s.key){abort(true);return;}
        hit=selectMemories(last.t,rows,st,v.start,now,raw,Math.min(room,raw.intent.memory?1800:360));
        if(raw.deadline)hit.reasons.push('索引未就绪或超时，本轮仅查记忆卡');
        const body=[timeLine(st,rows,now),...hit.items.map(r=>r.body)].join('\n');
        const free=L.hard-total(v,rows)-estimate(body);
        if(free>=0){
            const hint=expressionHint(rows,v,st.opts.adaptiveStyle,free);
            style=hint.habit?'本轮提醒 · '+hint.habit:hint.guide?'已加入表达引导':'';
            v.injections.push({pos,id:last.id,body:hint.text?body+'\n'+hint.text:body,
                styleGuide:hint.guide,habit:hint.habit,refs:hit.items.map(r=>r.ref)});
            st.used=st.used.filter(r=>r.pos<pos).slice(-80).concat(hit.items.map(h=>({id:h.ref,natural:h.natural,pos,at:now})));
        }
    }
    v.last=now;
    const n=total(v,rows),prepared=st.pending;
    const rebuilt=renderView(v,chat,rows);
    if(n>L.hard||!rebuilt.includes(chat.at(-1)))throw Error('上下文超出预算，已保护本轮原文');
    chat.splice(0,chat.length,...rebuilt);
    s.trace={n,L,why,ms:performance.now()-t0,hit,style,kept:rows.length-v.start};
    pendingRequest={s,start:now,len:n,marker:v.base.slice(0,12)};
    if(n>=L.soft&&!prepared)setTimeout(()=>{
        if(!s.closed&&st.active===v&&st.opts.enabled){prepareNext(st,rows,L,now);void persist(s);ui?.refresh();}
    },0);
    void persist(s);ui?.refresh();
}
globalThis.charlotteMemoryBeforeSend=async(...args)=>{
    try{await before(...args);}catch(e){
        report(e);
        if(current?.state.opts.enabled){current.sendError=current.error;args[2]?.(true);warn('本轮已暂停，原文保留。'+e.message);}
    }
};
function finalPrompt(data){
    const p=pendingRequest;
    if(!p||data.dryRun||!Array.isArray(data.messages||data.chat)||p.s!==current)return;
    const messages=data.messages||data.chat,s=p.s;
    const measured=measure(messages,s.prev);
    const found=messages.some(m=>Array.isArray(m.content)
        ?m.content.some(part=>typeof part?.text==='string'&&part.text.includes(p.marker))
        :typeof m.content==='string'&&m.content.includes(p.marker));
    s.trace.measured={...measured,hashes:undefined,found};
    s.trace.profile=data.model||'';
    s.trace.checked=!!data.messages;
    if(data.messages){
        s.prev=measured.hashes;
        s.overhead=found?Math.max(0,measured.input-p.len+260):0;
        if(!found){s.error='未检测到快照，可能被酒馆预算或预设裁掉。请增加预留量。';warn(s.error);}
        else if(measured.input>s.trace.L.cap){s.error='最终输入估计超过插件上限，请检查预设和附件。';warn(s.error);}
        if(!found||measured.input>s.trace.L.cap)s.sendError=s.error;
        pendingRequest=null;
    }
    ui?.refresh();
}
function profiles(){
    const ctx=context();
    if(!ctx?.ConnectionManagerRequestService?.sendRequest)return [];
    return (ctx.extensionSettings?.connectionManager?.profiles||[]).filter(p=>p.id&&p.name&&p.mode!=='tc');
}
function schedule(s,delay=20000){
    if(!s||s.closed)return;
    clearTimeout(s.timer);
    if(s.state.opts.enabled&&s.state.opts.profile&&!s.paused)s.timer=setTimeout(()=>runJob(s).catch(report),delay);
}
async function runJob(s){
    if(s.closed||s!==current||s.key!==identity(context()))return;
    const st=s.state,o=st.opts,ctx=context();
    if(!o.enabled||!o.profile||s.paused)return;
    if(document.hidden||runningJob||ctx.isGenerating?.()||Date.now()-lastTyping<18000||document.getElementById('send_textarea')?.value.trim()){
        schedule(s);return;
    }
    sync(s);
    const j=nextJob(st,s.rows);
    if(!j)return;
    const day=clock(Date.now(),o).date;
    if((st.jobs[day]||0)>=o.maxJobs){s.error='已达今日整理次数上限';return;}
    if(!profiles().some(p=>p.id===o.profile))throw Error('总结连接已失效，请重新选择');
    const controller=new AbortController();
    runningJob={controller,s};
    const timeout=setTimeout(()=>controller.abort('timeout'),120000);
    try{
        st.jobs[day]=(st.jobs[day]||0)+1;
        await persist(s);
        if(s.closed||controller.signal.aborted||s!==current||identity(context())!==s.key)return;
        const result=await ctx.ConnectionManagerRequestService.sendRequest(o.profile,j.prompt,1500,
            {stream:false,signal:controller.signal,extractData:true,includePreset:false,includeInstruct:false});
        if(s.closed||controller.signal.aborted||s!==current||s.state!==st||s.key!==identity(context()))return;
        sync(s);
        finishJob(st,s.rows,j,result.content);
        if(st.pending&&st.active&&s.trace)prepareNext(st,s.rows,s.trace.L,Date.now());
        s.error='';await persist(s);
    }catch(e){
        if(!controller.signal.aborted||controller.signal.reason==='timeout'){
            s.paused=true;s.error='后台整理暂停，检查接口或返回格式后保存设置以重试。';
        }
    }finally{
        clearTimeout(timeout);runningJob=null;schedule(s,45000);ui?.refresh();
    }
}

function reset(s){
    s.state.active=null;s.state.pending=null;s.prev=[];s.trace=null;s.budget=null;s.overhead=0;
    if(pendingRequest?.s===s)pendingRequest=null;
    s.lastInfo='下次生成将重建快照';
}
function requireSession(){
    if(!current||identity(context())!==current.key)throw Error('请先打开单人聊天');
    return current;
}
async function settings(opts){
    const s=requireSession(),st=s.state;
    stopJob();sync(s);
    if(opts.profile&&opts.profile!==st.opts.profile)st.cursor=st.startAt=s.rows.length;
    if(!opts.profile)st.cursor=st.startAt=null;
    if(!opts.enabled&&opts.profile)st.cursor=st.startAt=s.rows.length;
    if(!st.opts.enabled&&opts.enabled&&opts.profile)st.cursor=st.startAt=s.rows.length;
    s.paused=false;s.error='';
    if(['mode','offset','rollover','target','reserve','hard','soft','enabled','adaptiveStyle'].some(k=>opts[k]!==st.opts[k]))reset(s);
    st.opts=opts;await persist(s);schedule(s);
}
async function importData(file){
    const s=requireSession(),text=await file.text();
    if(s!==current)throw Error('聊天已切换');
    sync(s);
    if(/\.jsonl$/i.test(file.name)){
        const messages=parseJSONL(text),cache={};
        const rows=syncRows(cache,messages).rows;
        if(rows.length>s.rows.length||rows.some((r,i)=>s.rows[i].id!==r.id))throw Error('原文不匹配，请先在酒馆导入并打开对应的 JSONL，再启用本扩展。');
        return '已核对 '+rows.length+' 条消息。本聊天已自动建索引，未重复导入。';
    }
    const pack=JSON.parse(text);
    if(pack.format!=='charlotte-memory/1'||!Array.isArray(pack.cards))throw Error('仅接受记忆手帐导出的存档或记忆卡包');
    if(pack.ids&&(!Array.isArray(pack.ids)||pack.ids.some((id,i)=>s.rows[i]?.id!==id)))throw Error('原文与备份不一致。请先恢复相应酒馆聊天。');
    const additions=pack.cards.map(data=>{
        const c=card(data,s.rows);
        if(c.proof!==data.proof)throw Error('第 '+(c.a+1)+' 条附近的原文不匹配，请确认聊天版本');
        return c;
    });
    if(!confirm('向当前聊天合并 '+additions.length+' 张记忆卡？同一编号的卡保留当前版本。不会更改聊天原文。'))return '已取消';
    let n=0;
    for(const c of additions)if(!s.state.cards.some(x=>x.id===c.id)){s.state.cards.push(c);n++;}
    if(pack.ids&&Array.isArray(pack.notes))s.state.notes=pack.notes.filter(x=>Number.isInteger(x.end)&&x.end>=0&&x.end<pack.ids.length&&typeof x.text==='string').slice(-50).map(x=>({end:x.end,text:brief(x.text,240)}));
    if(pack.ids&&Array.isArray(pack.suppressed))s.state.suppressed=[...new Set([...s.state.suppressed,...pack.suppressed.filter(x=>typeof x==='string')])];
    reset(s);await persist(s);return '新增 '+n+' 张，跳过重复 '+(additions.length-n)+' 张';
}
function download(raw=false){
    const s=requireSession();sync(s);
    const {ids,cards,notes,suppressed}=s.state;
    const data=raw?[JSON.stringify({user_name:context().name1,character_name:context().name2,chat_metadata:{}}),...source().map(m=>JSON.stringify({name:m.name,is_user:m.is_user,is_system:false,mes:m.mes,send_date:m.send_date,extra:{}}))].join('\n'):
        JSON.stringify({format:'charlotte-memory/1',ids,cards,notes,suppressed},null,2);
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
    a.download='Charlotte-'+new Date().toISOString().slice(0,10)+(raw?'-正文.jsonl':'-手帐.json');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
const api={
    session:()=>current,profiles,settings,importData,download,ctx:context,load,
    async rebase(){const s=requireSession();reset(s);await persist(s);},
    async forget(i){
        const s=requireSession();const id=s.rows[i].id;
        s.state.suppressed=s.state.suppressed.includes(id)?s.state.suppressed.filter(x=>x!==id):[...s.state.suppressed,id];reset(s);await persist(s);
    },
    async change(data,previous,remove=false){
        const s=requireSession();sync(s);
        const c=remove?null:card(data,s.rows);
        if(previous)s.state.cards=s.state.cards.filter(x=>x.id!==previous);
        if(c&&!s.state.cards.some(x=>x.id===c.id))s.state.cards.push(c);
        reset(s);await persist(s);
    },
    async preview(q){
        const s=requireSession();sync(s);
        const raw=await find(s,q,s.rows.length,'',3000);
        if(raw.deadline)throw Error('索引仍在准备，请稍后重试');
        const hit=selectMemories(q,s.rows,{...s.state,active:null,used:[]},s.rows.length,Date.now(),raw,1600);
        return hit;
    },
    async clear(){
        const s=requireSession();stopJob();s.state=fresh();reset(s);
        s.lastInfo='已移除插件存档，原文仍在酒馆';s.error='';await db.erase(s.key);
    }
};
function boot(){
    if(document.getElementById('cm-shelf'))return;
    const ctx=context();
    if(!ctx||!document.getElementById('extensions_settings')){setTimeout(boot,500);return;}
    ui=mount(api);
    const ev=ctx.eventTypes||ctx.event_types;
    function listen(name,f){if(ev[name])ctx.eventSource.on(ev[name],f);}
    const reload=()=>{close();load().catch(report);};
    listen('CHAT_CHANGED',reload);listen('APP_READY',()=>load().catch(report));
    listen('GENERATION_STARTED',()=>{stopJob();pendingRequest=null;});
    listen('CHAT_COMPLETION_PROMPT_READY',finalPrompt);
    listen('CHAT_COMPLETION_SETTINGS_READY',finalPrompt);
    let timer;
    const changed=()=>{
        clearTimeout(timer);
        timer=setTimeout(async()=>{
            const s=await load();if(!s)return;
            if(context()?.isGenerating?.())return;
            sync(s);schedule(s);ui?.refresh();
        },300);
    };
    for(const name of ['MESSAGE_EDITED','MESSAGE_DELETED','MESSAGE_SWIPED','GENERATION_ENDED','MESSAGE_RECEIVED'])listen(name,changed);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(current);});
    document.getElementById('send_textarea')?.addEventListener('input',()=>{lastTyping=Date.now();});
    load().catch(report);
}
boot();
