const http=require('http'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const file=process.env.DATA_FILE||path.join(__dirname,'data.json');
let db={articles:[],settings:{title:'Sakarya Son Durum',description:'Bir haberden daha fazlası',menu:'Gündem,Spor,Ekonomi,Asayiş,İlçeler',social:'',breaking:'',advertisement:'',links:''}};
try{db=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
const save=()=>{fs.writeFileSync(file+'.tmp',JSON.stringify(db));fs.renameSync(file+'.tmp',file)};
const sessions=new Map();
const send=(res,status,data,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(type.startsWith('application/json')?JSON.stringify(data):data)};
http.createServer(async(req,res)=>{try{
const u=new URL(req.url,'http://localhost'),p=u.pathname;
const auth=()=>{const token=(req.headers.cookie||'').match(/(?:^|; )session=([a-f0-9]+)/)?.[1];return token&&sessions.get(token)>Date.now()};
const body=async()=>{let s='';for await(const c of req){s+=c;if(s.length>2000000)throw Error('Too large')}return JSON.parse(s)};
if(p==='/api/login'&&req.method==='POST'){const b=await body();if(!process.env.ADMIN_PASSWORD||b.password!==process.env.ADMIN_PASSWORD)return send(res,401,{error:'Giriş başarısız'});const t=crypto.randomBytes(32).toString('hex');sessions.set(t,Date.now()+86400000);res.setHeader('Set-Cookie','session='+t+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400');return send(res,200,{ok:true})}
if(p==='/api/public')return send(res,200,{settings:db.settings,articles:db.articles.filter(a=>a.status==='published')});
if(p==='/api/admin'){if(!auth())return send(res,401,{error:'Giriş gerekli'});if(req.method==='GET')return send(res,200,db);if(req.method==='POST'){const b=await body();if(!Array.isArray(b.articles)||!b.settings)return send(res,400,{error:'Geçersiz veri'});db=b;save();return send(res,200,{ok:true})}}
if(p==='/'||p==='/admin'||p.startsWith('/haber/'))return send(res,200,fs.readFileSync(path.join(__dirname,'index.html')),'text/html; charset=utf-8');
return send(res,404,{error:'Bulunamadı'});
}catch(e){return send(res,500,{error:'İşlem başarısız'})}}).listen(process.env.PORT||3000,'0.0.0.0');
