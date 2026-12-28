import {categories,clock,age,inferDates,brief,defaults} from './engine.js';
export function mount(api){
    const button=document.createElement('button');
    button.id='cm-shelf';button.type='button';button.textContent='记忆手帐  ·  打开';
    document.getElementById('extensions_settings').append(button);
    const d=document.createElement('dialog');d.id='cm-book';
    document.body.append(d);
    d.innerHTML='<div class="cm-shell"><header><span><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18M12 3v9l2.5-2 2.5 2V3"/></svg>记忆手帐</span><button id="cm-close" aria-label="关闭">×</button></header>'+
    '<nav><button data-tab="home">概览</button><button data-tab="cards">记忆卡</button><button data-tab="time">时间线</button><button data-tab="debug">回放</button><button data-tab="settings">设置</button></nav>'+
    '<div class="cm-page"></div><div id="cm-status" role="status"></div></div>';
    const $=q=>d.querySelector(q),page=$('.cm-page');
    let tab='home',editing=null,pageNo=0,filter='',cat='',viewSession;
    function el(tag,text,cls='',parent=page){
        const node=document.createElement(tag);node.className=cls;
        if(text!=null)node.textContent=text;
        parent?.append(node);return node;
    }
    const note=(s,p=page)=>el('p',s,'cm-muted',p);
    const section=(title,p=page)=>el('h3',title,'',p);
    function action(text,fn,p=page,cls=''){
        const n=el('button',text,cls,p);n.type='button';
        n.onclick=async()=>{n.disabled=true;try{await fn();}catch(e){status(e.message,true);}finally{n.disabled=false;}};
        return n;
    }
    function status(text,bad=false){const bar=$('#cm-status');bar.textContent=text||'';bar.className=bad?'cm-bad':'';}
    function field(p,title,value,type='text',items=[]){
        const l=el('label',null,'cm-field',p);el('span',title,'',l);
        const n=el(type==='select'?'select':type==='textarea'?'textarea':'input',null,'',l);
        if(type==='select')for(const [k,v] of items)n.add(new Option(v,k));
        else if(type!=='textarea')n.type=type;
        if(type==='checkbox')n.checked=!!value;else n.value=value??'';
        if(type==='textarea')n.rows=4;
        return n;
    }
    function pairs(p,data){
        for(const [a,b] of data){const row=el('div',null,'cm-pair',p);el('span',a,'',row);el('strong',b,'',row);}
    }
    function jump(name){tab=name;filter='';cat='';pageNo=0;editing=null;draw();}
    const number=x=>Number(x).toLocaleString('zh-CN');
    function draw(){
        viewSession=api.session();
        page.replaceChildren();page.scrollTop=0;status('');
        d.querySelectorAll('nav button').forEach(n=>n.setAttribute('aria-selected',String(n.dataset.tab===tab)));
        const s=viewSession;
        if(!s){note('请先打开一个单人聊天。群聊暂不接管。');return;}
        const st=s.state,o=st.opts,rows=s.rows,t=s.trace,ctx=api.ctx();
        if(s.error)status(s.error,true);
        if(tab==='home'){
            const hero=el('div',null,'cm-hero');
            el('small',o.enabled?'●  当前聊天已启用':'○  当前聊天未接管','',hero);
            el('h2',ctx.name2||'单人聊天','',hero);
            el('div',number(rows.length)+' 条原文　 /　 '+number(st.cards.length)+' 张记忆卡','',hero);
            const btn=action(o.enabled?'暂停接管':'为此聊天启用',async()=>{
                await api.settings({...o,enabled:!o.enabled});draw();
            },hero,'cm-primary');
            if(ctx.mainApi!=='openai'){note('请在酒馆中选择 Chat Completion 连接。');btn.disabled=true;}
            note('只处理当前聊天的发送副本。原始记录由酒馆保存。');
            section('本轮上下文 · v0.1.2');
            const box=el('div',null,'cm-box');
            const n=t?.measured?.input||t?.n||0, cap=s.budget?.L.cap??o.hard;
            const line=el('div',null,'cm-line',box);
            el('strong',n?'约 '+number(n)+' tokens':s.budget?'尚未组装请求':'等待本轮请求','',line);
            el('span','上限 '+number(cap),'',line);
            const bar=el('div',null,'cm-meter',box);el('div',null,'',bar).style.width=Math.min(100,n/(cap||1)*100)+'%';
            if(s.budget){
                const {L,original,processed,media}=s.budget;
                const fmt=x=>x==null?'未知':number(x);
                const detail=el('details',null,'',box);
                detail.open=!t;
                el('summary','预算明细（估算）','',detail);
                pairs(detail,[['上下文 / 回复',fmt(L.context)+' / '+fmt(L.reply)],['酒馆传入的输入上限',fmt(L.hook)],
                    ['手帐上限 / 本轮预留',fmt(o.hard)+' / '+fmt(L.reserve)],['本轮可用',fmt(L.hard)],
                    ['末条原文 / 处理后',fmt(original)+' / '+fmt(processed)],['末条媒体数',fmt(media)]]);
            }
            pairs(box,[['关键词索引',s.ready>=rows.length?'就绪':'正在建立'],['保留原文',st.active?number(Math.max(0,rows.length-st.active.start))+' 条':'待生成'],['下一份快照',st.pending?'已准备':'未准备'],['后台整理',!o.profile?'关闭':s.paused?'暂停':'待整理 '+Math.max(0,rows.length-st.cursor)+' 条']]);
            if(s.lastInfo)note(s.lastInfo);
            section('资料与备份');
            const file=el('input',null,'cm-hide');file.type='file';file.accept='.json,.jsonl';
            file.onchange=async()=>{if(file.files[0])try{const msg=await api.importData(file.files[0]);draw();status(msg);}catch(e){status(e.message,true);}file.value='';};
            const row=el('div',null,'cm-actions');
            action('导入 / 核对',()=>file.click(),row);
            action('导出手帐',()=>api.download(),row);
            action('导出正文',()=>api.download(true),row);
            note('打开聊天即建立索引。JSONL 只核对原文。手帐与正文请分别备份，含私人内容。');
        }else if(tab==='cards'){
            if(editing){
                const c=editing;
                section(c.id?'编辑记忆':'新增记忆');
                const kind=field(page,'类别',c.kind||'经历','select',categories.map(k=>[k,k]));
                const text=field(page,'内容',c.text,'textarea');
                const tags=field(page,'联想词，用空格分开',c.tags);
                const date=field(page,'事件日期（可留空）',c.date,'date');
                const due=field(page,'提醒日期（可留空）',c.due,'date');
                const group=el('div',null,'cm-grid');
                const a=field(group,'起始消息',c.a>=0?c.a+1:'','number'),b=field(group,'结束消息',c.b>=0?c.b+1:'','number');
                const pin=field(page,'优先放入冻结快照',c.pin,'checkbox'),off=field(page,'停用这张卡',c.off,'checkbox');
                note('私记卡从不注入。外传卡仅供谈论虚构故事时检索。停卡不会隐藏原始聊天。');
                const row=el('div',null,'cm-actions');
                action('保存记忆',async()=>{
                    const entry={kind:kind.value,text:text.value,tags:tags.value,date:date.value,due:due.value,a:a.value?+a.value-1:-1,b:b.value?+b.value-1:a.value?+a.value-1:-1,pin:pin.checked,off:off.checked};
                    await api.change(entry,c.id);editing=null;draw();
                },row,'cm-primary');
                action('取消',()=>{editing=null;draw();},row);
                if(c.id)action('删除',async()=>{if(confirm('只删除这张卡？原文保留。')){await api.change(null,c.id,true);editing=null;draw();}},row,'cm-danger');
                return;
            }
            const row=el('div',null,'cm-line');
            section('记忆与日记',row);action('＋ 新增',()=>{editing={};draw();},row,'cm-primary');
            const search=field(page,'搜索',filter,'search');
            const catBox=field(page,'分类',cat,'select',[['','全部'],...categories.map(x=>[x,x])]);
            const list=el('div');
            const fill=()=>{
                list.replaceChildren();
                const found=st.cards.filter(c=>(!cat||c.kind===cat)&&(c.text+c.date+c.tags).includes(filter)).reverse();
                if(!found.length)note('还没有匹配的记忆。可以手动添加，也可以从时间线摘录。',list);
                for(const c of found.slice(pageNo*15,pageNo*15+15)){
                    const box=el('div',null,'cm-box',list);
                    el('small',[c.kind,c.date,c.pin?'置顶':'',c.off?'已停用':'',c.a>=0?'#'+(c.a+1)+'–'+(c.b+1):'手动'].filter(Boolean).join(' · '),'',box);
                    el('p',c.text,'',box);const line=el('div',null,'cm-actions',box);
                    action('编辑',()=>{editing=c;draw();},line);
                    if(c.a>=0)action('查看原话',()=>openText(c.a,c.b,box),line);
                }
                pager(found.length,list,fill);
            };
            search.oninput=()=>{filter=search.value;pageNo=0;fill();};catBox.onchange=()=>{cat=catBox.value;pageNo=0;fill();};fill();
        }else if(tab==='time'){
            const missing=rows.filter(r=>!r.d).length;
            section('原文时间线');
            note('按发送顺序排列 · 缺失时间 '+missing+' 条。日期线索仅来自你的原话，不回填精确时间。');
            const hints=new Map(inferDates(rows,o).map(h=>[h.i,h.day]));
            const query=field(page,'词句、日期或 #编号',filter,'search');
            const list=el('div');
            const fill=()=>{
                list.replaceChildren();
                const found=rows.filter(r=>!filter||(filter[0]==='#'?r.i+1===Number(filter.slice(1)):r.t.includes(filter)||clock(r.d,o).date.includes(filter)||(hints.get(r.i)||'').includes(filter))).reverse();
                for(const r of found.slice(pageNo*15,pageNo*15+15)){
                    const box=el('div',null,'cm-box',list);
                    el('small','#'+(r.i+1)+' · '+(r.u?'你':ctx.name2)+' · '+(hints.has(r.i)?'线索 '+hints.get(r.i):clock(r.d,o).dateTime),'',box);
                    const p=el('p',brief(r.t,135),'',box);
                    const line=el('div',null,'cm-actions',box);
                    if(r.t.length>135)action('展开',()=>{p.textContent=r.t;},line);
                    action('摘录',()=>{tab='cards';editing={a:r.i,b:r.i,text:brief(r.t,420),kind:'经历'};filter='';pageNo=0;draw();},line);
                    if(!st.suppressed.includes(r.id))action('不再单独召回',async()=>{await api.forget(r.i);fill();},line);
                    else action('恢复原文召回',async()=>{await api.forget(r.i);fill();},line);
                }
                pager(found.length,list,fill);
            };
            query.oninput=()=>{filter=query.value;pageNo=0;fill();};fill();
        }else if(tab==='debug'){
            section('召回试验');
            note('在全部历史中查找，不发送请求，不写入记忆。此处忽略当前窗口和冷却。');
            const q=field(page,'输入一句话','','search');q.placeholder='例如：那晚毛豆、烤鸭和电影…';
            const result=el('div');
            const test=action('在手机上检索',async()=>{
                if(!q.value.trim())return;
                const t0=performance.now(),hit=await api.preview(q.value);
                result.replaceChildren();showHit(hit,result);
                note('检索 '+Math.round(performance.now()-t0)+' ms',result);
            },page,'cm-primary');page.insertBefore(test,result);
            section('上次构建请求');
            if(t){
                const box=el('div',null,'cm-box');
                pairs(box,[['插件组装',Math.round(t.ms)+' ms'],['理论前缀复用',t.measured?t.measured.percent+'%':'待测'],['实际缓存','未提供'],['窗口',t.why||'原窗口追加'],['快照标记',t.measured?(t.measured.found?'保留':'未找到'):'待测']]);
                pairs(box,[['自然切换',o.adaptiveStyle?(t.style||'本轮无新提醒'):'关闭']]);
                showHit(t.hit,page);
                if(t.measured){
                    section('单轮费用试算');
                    note('按账单填写计费用量和缓存读取占比。初始输入量为本地估算，默认零命中。示例价格可改，未计额外费用。');
                    const g=el('div',null,'cm-grid');
                    const f=[['输入价 / 百万',0.375],['输出价 / 百万',1.875],['计费输入量',t.measured.input],['计费输出量',1000],['假设命中率 %',0],['缓存价格除数',20],['按次价 / 元',0.01]].map(([k,v])=>field(g,k,v,'number'));
                    const quote=el('div',null,'cm-box');
                    const calc=()=>{
                        quote.replaceChildren();
                        const [ip,op,it,ot,percent,discount,per]=f.map(n=>+n.value);
                        if(f.some(n=>!n.value||+n.value<0)||percent>100||discount<1){note('请检查价格和命中比例。',quote);return;}
                        const cold=(it*ip+ot*op)/1e6, saving=it*ip*(1-1/discount)/1e6;
                        const p=cold-saving*percent/100;
                        const threshold=cold<per?'零命中也更省':!saving||cold-saving>=per?'按次更省或持平':'超过约 '+((cold-per)/saving*100).toFixed(1)+'%';
                        pairs(quote,[['零命中','¥'+cold.toFixed(5)],['按量更省的条件',threshold]]);
                        pairs(quote,[['只按输入输出估算','¥'+p.toFixed(5)],['按次','¥'+per.toFixed(5)],['每月 3000 轮差额','¥'+Math.abs(per-p).toFixed(2)+' · '+(p<per?'按量低':p>per?'按次低':'相同')]]);
                    };
                    f.forEach(n=>{n.step='any';n.oninput=calc;});calc();
                }
            }else note('启用后发出一条消息即可查看。');
            const replies=ctx.chat.filter(m=>!m.is_user&&m.gen_started&&m.gen_finished);
            const waits=replies.map(m=>m.extra?.time_to_first_token).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
            const count=waits.length, median=count?(waits[Math.floor((count-1)/2)]+waits[Math.floor(count/2)])/2000:0;
            const box=el('div',null,'cm-box');
            pairs(box,[['首 Token 中位数',count?median.toFixed(1)+' 秒 · '+count+' 次':'无计时数据'],['已完成总结',st.completed+' 批'],['本地记录的总结尝试',Object.values(st.jobs).reduce((a,b)=>a+b,0)+' 次']]);
            note('理论复用只比较当前页面前后两次请求，从首条开始逐条检查。实际费用与命中量以中转站账单为准。');
            action('下轮重建快照',async()=>{await api.rebase();draw();status('已安排');});
        }else if(tab==='settings'){
            section('上下文预算');
            note('总输入估算值，包含为角色卡等预留的空间。酒馆限制更小时自动降低。');
            const grid=el('div',null,'cm-grid'),fields={};
            for(const [k,title] of Object.entries({target:'重建目标',soft:'软上限',hard:'硬上限',reserve:'预设与误差预留',gap:'空闲切换（分钟）',rollover:'生活换日（时）',offset:'UTC 时差',batch:'每批轮数',maxJobs:'每日总结上限'}))fields[k]=field(grid,title,o[k],'number');
            const mode=field(page,'时间模式',o.mode,'select',[['daily','现实日常'],['scene','连续剧情']]);
            const natural=field(page,'允许低频自然联想',o.natural,'checkbox');
            const adaptiveStyle=field(page,'自然切换（闲聊与剧情）',o.adaptiveStyle,'checkbox');
            note('闲聊可直接接话，剧情按需展开。本地检查最近 10 条角色回复，反复出现相同写法时偶尔提醒。不会改写原文或额外请求模型。');
            section('后台整理');
            const profile=field(page,'酒馆连接配置',o.profile,'select',[['','关闭 · 仅本地检索'],...api.profiles().map(p=>[p.id,p.name])]);
            note('选择后仅将此后新增的可见正文分批发给所选连接，可能产生费用。新消息优先，关闭页面时未完成任务下次继续。关闭整理会清空队列。');
            if(!api.profiles().length)note('没有可用连接。请在酒馆连接管理器中保存 Chat Completion 配置。');
            action('保存设置',async()=>{
                const next={...o,mode:mode.value,natural:natural.checked,adaptiveStyle:adaptiveStyle.checked,profile:profile.value};
                for(const [k,n] of Object.entries(fields)){
                    if(!n.value||!Number.isInteger(+n.value))throw Error('请填写整数');
                    next[k]=+n.value;
                }
                if(next.reserve<500||next.target<=next.reserve+1200||next.soft<=next.target||next.hard<=next.soft||next.hard>2000000)throw Error('需满足 预留 + 1200 < 重建目标 < 软上限 < 硬上限');
                if(next.rollover<0||next.rollover>23||next.offset< -12||next.offset>14||next.batch<1||next.batch>60||next.gap<0||next.maxJobs<1||next.maxJobs>100)throw Error('请检查时区、每日次数（1–100）与批量（1–60）');
                if(next.profile&&next.profile!==o.profile&&!confirm('将今后新增的聊天正文发给连接「'+profile.selectedOptions[0].text+'」整理，可能按中转站价格计费。确认开启？'))return;
                await api.settings(next);draw();status('已保存');
            },page,'cm-primary');
            section('本地存储');
            note('只在当前浏览器和酒馆地址生效。清除站点数据会丢失插件存档，请定期备份。');
            action('清空此聊天的插件存档',async()=>{if(confirm('无法撤销。确认已备份并仅清空本聊天的插件记忆？')){await api.clear();jump('home');}},page,'cm-danger');
        }
        function pager(len,p,fill){
            const row=el('div',null,'cm-line',p);
            if(pageNo)action('上一页',()=>{pageNo--;fill();page.scrollTop=0;},row);
            note('共 '+len+' 条',row);
            if((pageNo+1)*15<len)action('下一页',()=>{pageNo++;fill();page.scrollTop=0;},row);
        }
        function openText(a,b,p){
            if(p.querySelector('details'))return;
            const details=el('details',null,'',p);details.open=true;el('summary','来源原文','',details);
            for(const r of rows.slice(a,Math.min(b+1,a+25)))el('p','#'+(r.i+1)+' '+r.t,'',details);
        }
        function showHit(hit,p){
            for(const h of hit.items){const box=el('div',null,'cm-box',p);el('small',h.score+' 分 · '+(h.i>=0?'#'+(h.i+1):'记忆卡'),'',box);el('p',h.body,'',box);}
            if(!hit.items.length)note('不注入 · '+hit.reasons.join(' / '),p);
            for(const h of hit.top)note((h.i>=0?'#'+(h.i+1):'记忆卡')+' · '+h.score+' 分　'+h.keys.join('  '),p);
        }
    }
    button.onclick=async()=>{try{await api.load();jump('home');d.showModal();}catch(e){alert('记忆手帐加载失败：'+e.message);}};
    $('#cm-close').onclick=()=>d.close();
    d.querySelectorAll('nav button').forEach(b=>b.onclick=()=>jump(b.dataset.tab));
    return {refresh(){
        const s=api.session();button.textContent='记忆手帐　'+(s?.state.opts.enabled?'● 已启用':'打开');
        if(d.open){if(s!==viewSession)jump('home');else if(tab==='home'&&!d.querySelector('input[type=file]:focus'))draw();else if(s?.error)status(s.error,true);}
    }};
}
