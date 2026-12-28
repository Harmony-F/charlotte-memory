import {Index} from './search.js';
const engine=new Index();
let rows=[];
onmessage=e=>{
    const {type,id,from,tail,query,cut,previous}=e.data;
    if(type==='sync'){
        rows=rows.slice(0,from).concat(tail);
        engine.update(rows,from);
        postMessage({type:'ready',length:rows.length});
    }else if(type==='query'){
        postMessage({id,result:engine.find(query,cut,{previous,suppressed:e.data.suppressed})});
    }
};
