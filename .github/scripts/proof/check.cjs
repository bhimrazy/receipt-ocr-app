const fs=require("fs"),path=require("path"),cp=require("child_process");
const {FlattenMap,AnyMap,originalPositionFor}=(()=>{const d=fs.readdirSync("node_modules/.bun").find(x=>x.startsWith("@jridgewell+trace-mapping"));return require(path.resolve("node_modules/.bun",d,"node_modules/@jridgewell/trace-mapping"))})();
const M=(f)=>new (FlattenMap||AnyMap)(JSON.parse(fs.readFileSync(f,"utf8")));
const [,,old,before,sent]=process.argv; const ids=new Map(); let leaks=0,nomatch=0,total=0;
const key=/"?encryptionKey\\?"?:\s*\\?"([^"\\]+)/.exec(fs.readFileSync("apps/web/.next/server/server-reference-manifest.js","utf8"))?.[1];
console.log("encryption key found in the manifest:",Boolean(key));
for(const z of fs.readdirSync(sent).filter(f=>f.endsWith(".zip"))){const dir=path.join(sent,z+".d");cp.execFileSync("unzip",["-qo",path.join(sent,z),"-d",dir]);
 const m=JSON.parse(fs.readFileSync(path.join(dir,"manifest.json"),"utf8"));const e=Object.entries(m.files);const maps=new Set(e.filter(([,v])=>v.type==="source_map").map(([,v])=>v.headers["debug-id"]));
 const js=e.filter(([,v])=>v.type==="minified_source");total+=js.length;for(const[,v]of js){ids.set(v.headers["debug-id"],1);if(!maps.has(v.headers["debug-id"]))nomatch++}
 for(const[k]of e){const t=fs.readFileSync(path.join(dir,k),"utf8");if(/-manifest\.[^/]*$/.test(k)||(key&&t.includes(key)))leaks++}
 console.log(z,"release",m.release,js.length,"bundles",maps.size,"maps")}
let missing=0,syntax=0,moved=0,wrong=0,indexMaps=0;const lines=fs.readFileSync(old,"utf8").trim().split("\n").map(l=>l.split("\t"));
for(const[js,map]of lines){const t=fs.readFileSync(js,"utf8");const id=/^\/\/# debugId=([0-9a-f-]+)/m.exec(t)?.[1];if(!id||!ids.has(id))missing++;
 if(cp.spawnSync("node",["--check",js]).status!==0&&cp.spawnSync("node",["--check",path.join(before,js)]).status===0)syntax++;
 const was=fs.readFileSync(path.join(before,js),"utf8").split("\n"),now=t.split("\n");let a,b;const raw=JSON.parse(fs.readFileSync(path.join(before,map),"utf8"));if(raw.sections)indexMaps++;
 try{a=M(path.join(before,map));b=M(map)}catch{continue}
 // The same code must still point at the same source after the added line.
 for(let l=0;l<was.length;l+=Math.max(1,Math.floor(was.length/5))){const col=Math.floor(was[l].length/2);if(was[l].length<20)continue;const n=now.indexOf(was[l]);if(n<0)continue;const o=originalPositionFor(a,{line:l+1,column:col}),p=originalPositionFor(b,{line:n+1,column:col});moved++;if(o.source!==p.source||o.line!==p.line||o.column!==p.column){wrong++;if(wrong<8)console.log("moved",js,map,{line:l+1,now:n+1},o,p)}}}
const use={};for(const[,m]of lines)use[m]=(use[m]||0)+1;console.log("maps used by more than one bundle:",lines.filter(([,m])=>use[m]>1).map(([j,m])=>path.basename(j)+" -> "+path.basename(m)));console.log({oldSelection:lines.length,uploaded:total,oldNotUploaded:missing,withoutMap:nomatch,manifestsOrKeys:leaks,syntaxErrors:syntax,indexMaps,positionsCompared:moved,positionsWrong:wrong});
if(missing||nomatch||leaks||syntax||wrong||total!==lines.length)process.exitCode=1;
