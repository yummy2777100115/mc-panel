const{createApp,ref,reactive,onMounted,onUnmounted,nextTick}=Vue
const app=createApp({setup(){
const logged=ref(false)
const f=ref({host:"",port:"22",user:"root",pass:"",mcpath:"/opt/mcserver",rem:false})
const ld=ref(false)
const on=ref(false),mem=ref("--"),pl=ref(0),ut=ref("--"),co=ref(""),ci=ref(""),a=ref(""),sd=ref(false)
const ad=ref(false),at=ref(""),al=ref(""),ap=ref(""),av=ref("");let acb=null
const groups=reactive([
{name:"玩家管理",open:true,cmds:[
{label:"OP 授权",cmd:"op",p:"请输入玩家名称"},
{label:"DEOP 去权",cmd:"deop",p:"请输入玩家名称"},
{label:"踢出玩家",cmd:"kick",p:"请输入玩家名称"},
{label:"封禁玩家",cmd:"ban",p:"请输入玩家名称"},
{label:"解封玩家",cmd:"pardon",p:"请输入玩家名称"},
{label:"白名单添加",cmd:"whitelist add",p:"请输入玩家名称"},
{label:"白名单移除",cmd:"whitelist remove",p:"请输入玩家名称"},
{label:"查看白名单",cmd:"whitelist list",p:""},
{label:"启用白名单",cmd:"whitelist on",p:""},
{label:"关闭白名单",cmd:"whitelist off",p:""}
]},
{name:"游戏模式",open:false,cmds:[
{label:"生存模式",cmd:"gamemode survival",p:"请输入玩家名称(可留空)"},
{label:"创造模式",cmd:"gamemode creative",p:"请输入玩家名称(可留空)"},
{label:"冒险模式",cmd:"gamemode adventure",p:"请输入玩家名称(可留空)"},
{label:"观察模式",cmd:"gamemode spectator",p:"请输入玩家名称(可留空)"}
]},
{name:"世界管理",open:false,cmds:[
{label:"设为白天",cmd:"time set day",p:""},
{label:"设为黑夜",cmd:"time set night",p:""},
{label:"天气晴朗",cmd:"weather clear",p:""},
{label:"天气下雨",cmd:"weather rain",p:""},
{label:"天气雷暴",cmd:"weather thunder",p:""},
{label:"保存世界",cmd:"save-all",p:""}
]},
{name:"物品/传送",open:false,cmds:[
{label:"给予物品",cmd:"give",p:"请输入 玩家名 物品ID 数量"},
{label:"传送玩家",cmd:"tp",p:"请输入 目标玩家 目的玩家"},
{label:"TP 坐标",cmd:"tp",p:"请输入玩家名 x y z"},
{label:"生成实体",cmd:"summon",p:"请输入实体ID"},
{label:"清除背包",cmd:"clear",p:"请输入玩家名称(可留空)"}
]},
{name:"服务器控制",open:true,cmds:[
{label:"重载服务器",cmd:"reload",p:""},
{label:"全服公告",cmd:"say",p:"请输入公告内容"},
{label:"设置难度",cmd:"difficulty",p:"请输入 peaceful/easy/normal/hard"},
{label:"游戏规则",cmd:"gamerule",p:"请输入规则名 值"},
{label:"查看在线",cmd:"list",p:""},
{label:"查看种子",cmd:"seed",p:""},
{label:"清空控制台",cmd:"clear-console",p:""}
]},
])
let t1=null,t2=null
const fs=async()=>{try{const r=await fetch("/api/status"),j=await r.json();on.value=j.online;if(j.online){mem.value=j.system_mem||"--";pl.value=j.players||0;ut.value=j.uptime_raw||"--"}}catch(e){}}
const fl=async()=>{try{const r=await fetch("/api/log?lines=60"),j=await r.json();co.value=j.log||"";nextTick(()=>{const e=document.getElementById("cbx");if(e)e.scrollTop=e.scrollHeight})}catch(e){}}
const act=async(x)=>{a.value=x;try{const r=await fetch("/api/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:x})}),j=await r.json();ElementPlus.ElMessage.success(j.result||"操作成功")}catch(e){ElementPlus.ElMessage.error(e.message)};a.value=""}
const sc=async()=>{const v=ci.value.trim();if(!v)return;try{await fetch("/api/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"cmd",cmd:v})});ci.value=""}catch(e){ElementPlus.ElMessage.error(e.message)}}
const runCmd=(grp,cmd)=>{if(cmd.p){at.value=cmd.label;al.value=cmd.p;ap.value=cmd.p;av.value="";acb=(val)=>{doCmd(cmd.cmd,val)};ad.value=true}else{doCmd(cmd.cmd)}}
const confirmArg=()=>{const v=av.value.trim();ad.value=false;if(acb)acb(v)}
const doCmd=(cmd,arg)=>{let full=cmd;if(arg)full=cmd+" "+arg;if(cmd==="clear-console"){co.value="";return};ci.value=full}
const out=async()=>{await fetch("/api/logout",{method:"POST"});clearInterval(t1);clearInterval(t2);logged.value=false}
const go=async()=>{ld.value=true;try{const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(f.value)}),j=await r.json();if(j.ok){if(f.value.rem)localStorage.setItem("ml",JSON.stringify(f.value));else localStorage.removeItem("ml");logged.value=true;fs();fl();t1=setInterval(fs,5000);t2=setInterval(fl,5000)}else{ElementPlus.ElMessage.error(j.msg||"登录失败")}}catch(e){ElementPlus.ElMessage.error("网络错误")};ld.value=false}
onMounted(async()=>{const s=localStorage.getItem("ml");if(s){try{Object.assign(f.value,JSON.parse(s))}catch(e){};f.value.rem=true}try{const r=await fetch("/api/session");const j=await r.json();if(j.ok){if(j.host)f.value.host=j.host;if(j.mcpath)f.value.mcpath=j.mcpath;logged.value=true;fs();fl();t1=setInterval(fs,5000);t2=setInterval(fl,5000)}}catch(e){}})
onUnmounted(()=>{clearInterval(t1);clearInterval(t2)})
return{logged,f,ld,on,mem,pl,ut,co,ci,a,sd,ad,at,al,ap,av,groups,runCmd,confirmArg,act,sc,out,go}}});
for(const[key,comp]of Object.entries(ElementPlusIconsVue||{}))app.component(key,comp);
app.use(ElementPlus).mount("#app");