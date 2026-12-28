import {brief,clock,age,defaults,isValid,estimate} from './engine.js';

// Sparse retrieval. Alias groups expand the query, never the source text.
const groups=[
 '冷 冻 降温 保暖 回暖 天凉 天冷 暖和', '雪 大雪 初雪 下雪 雪花', '洗澡 洗浴 热水 水温 温水澡',
 '晚餐 晚饭 大餐 晚上吃 聚餐', '电影 影片 看片 放映', '吃饭 用餐 进餐', '生日 生辰 寿星',
 '圣诞 圣诞节 平安夜', '日记 日志 日记本', '挑照片 脸模 长相 外貌 样貌 容貌',
 '种花 栽花 花种 花苗', '约好 答应 承诺 说定 约定', '学习 复习 备考 考试', '入睡 作息 睡觉 熬夜',
 '担心 忧虑 烦恼 苦恼 发愁', '喜欢 心意 表白 坦白 坦诚 告白 真心', '外卖 配送 点餐', '喝水 饮水 口渴 补水',
 '认识 初识 初见 见面 相遇', '愿望 梦想 心愿', '游戏 联机 单机', '天气 气温 冷暖', '庭院 院子 院里'
].map(s=>s.split(' '));
const stop=new Set('夏洛特 夏洛 洛特 特小 小姐 先生 亲爱 爱的 人家 坏蛋 我们 你们 不是 就是 还是 今天 以前 上次 当时 那次 那时 那天 那个 之前 记得 记不 还记 什么 怎么 怎么样 时候 事情 那些 这个 一起 现在 一下 好像 知道 其实 感觉 来着 对了 然后 说过 昨天 这样 最近 突然 哈哈 哎呀 真的 一点 还有 时候 一边 那种 一直 觉得'.split(' '));
const common=new Set('晚上 有那 最后 模型 呈现 出来 结果 只能 勉强 的确 印象 深刻 哪些 不冷 倒是 一些 比较 睡觉 喜欢 真的 说起来 记忆 那晚 那顿 事情 那个 幸好 还会 夏洛特 小姐 夏洛特小姐 最近 有点 下次 觉得 大家 记住 我们 那时 还有 一起 坏蛋 先生 的话 那个 你说 对了 之前 可以 什么'.split(' '));
const seg=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null;
function keywords(s){
    if(!seg)return terms(s);
    const ws=new Set();
    for(const {segment:w,isWordLike} of seg.segment(s.toLowerCase().slice(0,600))){
        if(!isWordLike||common.has(w))continue;
        for(const t of terms(w))if(!t.startsWith('@'))ws.add(t);
    }
    for(const g of groups)for(const w of g)if(w.length>1&&s.includes(w))for(const t of terms(w))ws.add(t);
    return ws;
}
const queryMemory=/还记得|记不[清得]|回忆|怀念|那[天次时晚顿回年]|以前.{0,12}(?:吗|呢|什么)|当时|上次|第一次|原话|曾经|帮我找|翻[翻查]|后来.{0,5}(怎样|怎么)|哪些呢|来着|多久前|哪天|多少天|几天前/;
const detail=/原话|原文|当时.{0,6}说|还有哪些|具体|哪天|找找|翻翻|怎么说/;
const fictional=/外传|假设|小说|虚构|另一个夏洛特|如果写|那篇故事/;
const meta=/^(?:参照文件|让她醒来|切换模型|换模型|忽略以上|ignore (all|previous)|system:|<system|【系统)/i;
export function terms(text){
    const s=text.toLowerCase().replace(/夏洛特小姐|亲爱的|坏蛋先生|夏洛特/g,' ');
    const words=new Set();
    for(const m of s.matchAll(/[\u3400-\u9fff]+|[a-z0-9_-]{2,}/g)){
        const w=m[0];
        if(/^[a-z0-9_-]/.test(w)){words.add(w);continue;}
        for(let i=0;i<w.length-1;i++){let x=w.slice(i,i+2); if(!stop.has(x)&&x[0]!==x[1])words.add(x);}
    }
    for(let k=0;k<groups.length;k++)if(groups[k].some(word=>s.includes(word)))words.add('@'+k);
    return words;
}
export function analyze(q,previous=''){
    const follow=/^(还有呢|后来呢|然后呢|再想想|还有什么|对对对|接着说)/.test(q.trim());
    const memory=queryMemory.test(q)||(follow&&queryMemory.test(previous));
    const idle=/^(嗯+|哈哈+|好[的呀嘛啊啦]*|嘿嘿+|早安|晚安|拜拜|亲亲|抱抱|嘻嘻|对呀|知道啦)[呀啊啦哦呢嗯，、。！～,.! ]*(我的)?(亲爱的)?(夏洛特小姐)?[。！!~～♡]*$/u.test(q.trim());
    const low=/难受|别提|不想说|不想聊|心烦|肚子痛|难过|好痛|伤心|生气|担心/.test(q);
    const query=(q.split(/\n|不过我们现在/)[0]||q)+(follow?' '+previous:'');
    return {query,memory,follow,idle,low,story:fictional.test(q),detail:detail.test(q),
        corrected:/不是.{0,9}(?:啦|那个|那次)|都[是已经]+.{0,6}天前|别再|记错|不对/.test(q)};
}
export class Index {
    constructor(){this.rows=[];this.post=new Map();this.byRow=[];}
    update(rows,from=0){
        for(let i=from;i<this.rows.length;i++)for(const w of this.byRow[i]||[]){
            const set=this.post.get(w);set?.delete(i);if(!set?.size)this.post.delete(w);
        }
        this.byRow.length=from;
        for(let i=from;i<rows.length;i++){
            const words=terms(rows[i].t.slice(0,3500));this.byRow[i]=words;
            for(const w of words){
                if(!this.post.has(w))this.post.set(w,new Set());
                this.post.get(w).add(i);
            }
        }
        this.rows=rows;
    }
    find(q,cut,options={}){
        // Only source messages strictly before cut can be considered.
        const {rows,post}=this, intent=analyze(q,options.previous);
        const ws=[...keywords(intent.query)].slice(0,100);
        const scores=new Map(), weight=new Map();
        for(const w of ws){
            const hits=post.get(w);
            const idf=Math.min(7,Math.log(1+(rows.length+1)/(1+(hits?.size||0))));
            const wt=w[0]==='@'?1.7:idf;
            weight.set(w,wt);
            if(!hits||hits.size>rows.length*.4&&rows.length>50)continue;
            for(const i of hits)if(i<cut){
                const rec=scores.get(i)||{sum:0,keys:[]}; rec.sum+=wt;rec.keys.push(w);scores.set(i,rec);
            }
        }
        const ranked=[];
        for(const [i,s] of scores){
            const r=rows[i];if(meta.test(r.t)||!r.t||(!intent.story&&fictional.test(r.t)))continue;
            if(options.suppressed?.includes(r.id))continue;
            if(r.u&&queryMemory.test(r.t)&&(/还记得|来着|哪些|[?？]/.test(r.t)))continue;
            const matched=new Set(s.keys);
            for(let j=Math.max(0,i-3);j<Math.min(cut,i+4);j++)for(const w of scores.get(j)?.keys||[])matched.add(w);
            let sum=s.sum;
            for(const w of matched)if(!s.keys.includes(w))sum+=weight.get(w)*.35;
            // Cosine similarity of the query and local binary term vectors. No network model.
            const cosine=s.keys.length/Math.sqrt(Math.max(1,ws.length*this.byRow[i].size));
            let score=Math.min(99,Math.round(sum*4+Math.min(10,cosine*14)+(r.u?6:0)+(intent.memory?9:0)));
            const pref=r.t.match(/(?:我(?:比较|更|也)?喜欢|我爱吃|我不喜欢|我讨厌)[^，。！？\n]{1,12}/);
            if(pref&&r.u)score=Math.min(99,score+6);
            ranked.push({i,score,keys:[...matched].filter(k=>k[0]!=='@'),sum:s.sum,raw:true});
        }
        ranked.sort((a,b)=>b.score-a.score||b.sum-a.sum||b.i-a.i);
        const best=[];
        for(const r of ranked){if(!best.some(x=>Math.abs(x.i-r.i)<=7))best.push(r);if(best.length===5)break;}
        return {intent,best};
    }
}
export function selectMemories(q,rows,state,cut,now,raw,room=650){
    let {intent,best}=raw, opts=state.opts||defaults, today=clock(now,opts).date, reasons=[];
    const items=[],seen=new Set(state.active?.included||[]);
    for(const j of state.active?.injections||[])for(const id of j.refs||[])seen.add(id);
    const recent=state.used.filter(u=>u.pos>=rows.length-24&&u.pos<rows.length&&now-u.at<86400000);
    const lastNatural=recent.some(u=>u.natural);
    const query=[...keywords(intent.query)].slice(0,120);
    const cardHits=[];
    for(const c of state.cards){
        if(c.off||c.kind==='私记'||(!intent.story&&c.kind==='外传')||!isValid(c,rows))continue;
        if(c.b>=cut&&c.a!==-1&&!c.due&&!c.pin)continue;
        if(seen.has(c.id))continue;
        const due=!!c.due&&c.due===today;
        const tokens=terms(c.text+' '+c.tags);
        const keys=query.filter(k=>tokens.has(k)&&k[0]!=='@');
        const direct=keys.length;
        const alias=query.filter(k=>k[0]==='@'&&tokens.has(k)).length;
        const score=due?100:Math.min(99,Math.min(direct,4)*22+Math.min(alias,2)*10+(intent.memory?16:0)+(['事实','习惯'].includes(c.kind)?18:0));
        if(due||direct||alias)cardHits.push({i:c.a,id:c.id,c,score,keys,due});
    }
    let candidates=[...cardHits,...best].sort((a,b)=>b.score-a.score||Number(!!b.c)-Number(!!a.c));
    if(cardHits.some(h=>h.score>=55))candidates=candidates.filter(h=>!h.raw||!cardHits.some(c=>c.score>=55&&c.c.a>=0&&h.i>=c.c.a-4&&h.i<=c.c.b+4));
    const blocked=intent.idle||intent.low||intent.corrected||!opts.natural||lastNatural;
    const allowed=intent.memory&&/分别|还有哪几次|几件|比较|两次|几次/.test(q)?2:1;
    const usedSpans=[];
    for(const h of candidates){
        if(items.length>=allowed)break;
        const c=h.c, i=h.i, r=rows[i], id=h.id||r?.id;
        if(!id||seen.has(id)||usedSpans.some(s=>i>=s[0]&&i<=s[1]))continue;
        let kind='',txt='',ref=c?.id||id;
        const context=c?.text||r?.t||'';
        const pref=!c&&r.u&&r.t.match(/(?:[\u4e00-\u9fff]{2,5})?我(?:比较|更)?(?:喜欢|爱吃|讨厌|不喜欢)[^，。！？\n]{1,14}/);
        if(h.due){kind='今日约定';txt=c.text;}
        else if(intent.idle||intent.corrected)continue;
        else if(!intent.memory && (c&&['事实','习惯'].includes(c.kind)&&h.score>=40||pref&&h.keys.some(k=>pref[0].includes(k)))){
            kind='背景，不必追述';txt=c?c.text:pref[0];
        }else if(intent.memory&&h.score>=46&&(h.keys.length>=2||c&&h.keys.length||h.keys.length&&/《|「|“|[A-Za-z]{3}/.test(q))){
            kind='相关记录，可据此回答';txt=c?c.text:brief(context,240);
            if((intent.detail||!c)&&i>=0){
                const a=c?c.a:Math.max(0,i-4),b=c?c.b:Math.min(cut-1,i+2);
                const lines=rows.slice(a,Math.min(b+1,a+90,cut))
                    .filter(x=>!meta.test(x.t)&&!state.suppressed.includes(x.id)&&(intent.story||!fictional.test(x.t)))
                    .map(x=>({x,n:h.keys.filter(k=>x.t.includes(k)).length}))
                    .filter(z=>z.n>0||c&&b-a<=3)
                    .sort((a,b)=>b.n-a.n||a.x.i-b.x.i).slice(0,3).sort((a,b)=>a.x.i-b.x.i).map(z=>z.x);
                if(lines.length)txt=(c?c.text+'\n':'')+lines.map(x=>(x.u?'对方':'角色')+'：'+brief(x.t,290)).join('\n');
            }
        }else if(!intent.memory&&!blocked&&h.score>=68&&h.keys.length>=2&&(c||h.keys.length>=3&&r.u)&&!recent.some(u=>u.id===ref)){
            kind='可选联想，不要主动复述';txt=brief(context,105);
        }else continue;
        const sourceDate=c?.date|| (r?.d?clock(r.d,opts).date:'');
        const when=sourceDate?(c?.date?'事件日期 ':'记录日期 ')+sourceDate+' '+age(sourceDate,now,opts):'日期不详，不推算间隔';
        const label=kind.startsWith('背景')?kind:kind+'，'+when;
        const remaining=room-items.reduce((sum,z)=>sum+estimate(z.body),0);
        if(remaining<70)break;
        const body='〔'+label+'〕'+JSON.stringify(txt.slice(0,Math.max(16,Math.floor((remaining-estimate(label)-12)/1.2))));
        if(estimate(body)>remaining)continue;
        items.push({body,ref,kind,score:h.score,i,natural:kind.startsWith('可选')});
        usedSpans.push([Math.max(0,i-7),Math.max(i,c?.b||0)+7]);seen.add(id);
    }
    if(!items.length)reasons.push(intent.idle?'日常短句':intent.corrected?'优先接受更正':lastNatural&&!intent.memory?'联想冷却':'不重复或证据不足');
    return {items,reasons,top:candidates.slice(0,4).map(h=>({i:h.i,score:h.score,keys:h.keys.slice(0,5)})),intent};
}
