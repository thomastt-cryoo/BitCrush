import {parse} from '@babel/parser';
const walk=(node,visit)=>{if(!node||typeof node!=='object')return;visit(node);for(const [key,value]of Object.entries(node)){if(['start','end','loc','extra'].includes(key))continue;if(Array.isArray(value))value.forEach(n=>walk(n,visit));else if(value&&typeof value==='object')walk(value,visit);}};
export function patchVideoImport(source) {
  const edits=[], seen=new Set();
  const replace=(text,old,value)=>{if(!text.includes(old))throw new Error('Video import patch anchor changed: '+old.slice(0,100));return text.replace(old,value);};
  walk(parse(source,{sourceType:'module'}),node=>{
    const name=node.type==='FunctionDeclaration'?node.id?.name:node.type==='VariableDeclarator'?node.id?.name:null;
    if(!['b0','w0','Kp','Y0','Op','j0','Nv','eh','sp','C0'].includes(name))return;
    let text=source.slice(node.start,node.end);
    if(['b0','j0','Kp'].includes(name))text='';
    if(name==='w0')text=`async function w0(file,options={extractAllFrames:true},onProgress){
      if(file.type==="image/gif"||file.name.toLowerCase().endsWith(".gif"))return v0(file,onProgress);
      const settings={fit:qp,maxDimension:fn.MAX_SAFE_IMPORT_DIMENSION,defaultFrameRate:fn.DEFAULT_FRAME_RATE,
        minFrameRate:fn.MIN_FRAME_RATE,maxFrameRate:fn.MAX_FRAME_RATE};
      if(window.electron?.ffmpeg&&(await window.electron.ffmpeg.getStatus()).installed){
        try{return await importNativeVideo(file,options,onProgress,settings);}
        catch(error){
          if(options.signal?.aborted||error.name==="AbortError")throw error;
          console.warn("Native video import failed; trying bundled codec:",error.message);
        }
      }
      return importBundledVideo(file,options,onProgress,{...settings,codec:new wd,coreURL:jd,wasmURL:kd,
        thumbnail:k0,memoryError:(width,height)=>new Zp(width,height)});
    }`;
    // A finalized native file supports ordinary edit lists and starts at zero.
    // Fragmented empty_moov output delays B-frame video behind its audio.
    if(name==='C0')text=replace(text,'v="frag_keyframe+empty_moov+default_base_moof"','v="+faststart"');
    if(name==='eh'){
      text=replace(text,'const z=f.useCallback(async(B,X)=>{const K=new AbortController;',
        'const te=f.useRef(null),z=f.useCallback(async(B,X)=>{T.current?.abort();const K=new AbortController;');
      text=replace(text,'G=>{g(G)});if(K.signal.aborted)return;l($),S(0),v(null),window.dispatchEvent(new CustomEvent("media-dimensions-loaded",{detail:{width:$.width,height:$.height}}))',
        'G=>{if(T.current===K)g(G)});if(K.signal.aborted){releaseImportedVideo($);return;}releaseImportedVideo(te.current);te.current=$;l($),S(0),v(null),window.dispatchEvent(new CustomEvent("media-dimensions-loaded",{detail:{width:$.width,height:$.height}}));return $');
      text=replace(text,'if($ instanceof ls)return;', 'if(K.signal.aborted||$ instanceof ls)return;');
      text=replace(text,'te=f.useRef(a),q=f.useRef(void 0);f.useEffect(()=>{const B=q.current,X=a?.nativeTempDir;B&&B!==X&&window.electron?.ffmpeg?.cleanupTempDir(B).catch(()=>{}),q.current=X,te.current=a},[a]);',
        'bcReleaseOnUnmount=()=>{T.current?.abort();T.current=null;releaseImportedVideo(te.current);te.current=null;};f.useEffect(()=>bcReleaseOnUnmount,[]);');
      text=replace(text,'l(B=>(B?.url&&URL.revokeObjectURL(B.url),null)),v(null),S(0),L.current.clearCache()},[])',
        'N(),releaseImportedVideo(te.current),te.current=null,l(null),v(null),S(0),L.current.clearCache()},[N])');
      text=replace(text,'at=Math.min(dt,zt)','at=Math.min(dt,zt,fn.WORKER_POOL_SIZE)');
      text=replace(text,'const Xt=await sp(Qe);','const Xt=await videoFrameTask(sp(Qe),`Reading video frame ${ft+1}`);');
      text=replace(text,'await R.processFrame(ft,Xt,_t,kt?void 0:Ct,Pt,"normal",void 0,!!Qe.filePath)','await videoFrameTask(R.processFrame(ft,Xt,_t,kt?void 0:Ct,Pt,"normal",void 0,!!Qe.filePath),`Rendering video frame ${ft+1}`)');
      text=replace(text,'await he.writeFileBinary(Me,ze)','await videoFrameTask(he.writeFileBinary(Me,ze),`Saving video frame ${ft+1}`)');
    }
    if(name==='sp')text=text.replaceAll('c.getContext("2d")','c.getContext("2d",{willReadFrequently:true})');
    if(name==='Op')text=replace(text,'n.jsx(Vn,{size:18}),','');
    if(name==='Y0'){
      text=replace(text,'=>{const w=', '=>{const [bitcrushImportError,setBitcrushImportError]=f.useState(null);const w=');
      text=replace(text,'Ae.play(),z.current=!0,L(!0),ge()&&At()',
        'Ae.play().catch(error=>{if(y.current!==Ae||!z.current||!Ae.paused)return;z.current=!1;L(!1);$t();if(error.name!=="AbortError")console.error("Could not play video:",error)}),z.current=!0,L(!0),ge()&&At()');
      text=replace(text,'s.name!==g.current?(g.current=s.name,tt(s,','s!==g.current?(g.current=s,setBitcrushImportError(null),tt(s,');
      text=replace(text,'console.error("Import failed:",Ae),alert(`Failed to import video: ${Ae.message}`)','g.current===s&&setBitcrushImportError(Ae.message||"Video import failed")');
      text=replace(text,'.then(()=>{d?.()})','.then(video=>{if(video&&g.current===s)d?.()})');
      text=replace(text,'children:fe?.message||"Preparing video..."}),fe&&',
        'children:fe?.message||"Preparing video..."}),pe&&h&&n.jsx("button",{className:"bc-button bc-cancel-import",onClick:h,children:"Cancel import"}),fe&&');
      // Export fills the frame cache even in Original mode. Only hide the video
      // when the corresponding processed overlay is actually being displayed.
      text=replace(text,'videoData:se,processedFrameUrl:te,onVideoRef:$','videoData:se,processedFrameUrl:N?te:null,onVideoRef:$');
      text=replace(text,'!se||pe?n.jsx(',`bitcrushImportError?n.jsxs("div",{className:"video-viewport-loading-container",role:"alert",children:[n.jsx("h3",{children:"Could not import video"}),n.jsx("p",{className:"bc-video-error",children:bitcrushImportError}),n.jsx("button",{className:"bc-button",onClick:()=>{setBitcrushImportError(null);tt(s,{extractAllFrames:true}).then(video=>{if(video&&g.current===s)d?.()}).catch(error=>{if(g.current===s)setBitcrushImportError(error.message)})},children:"Retry video import"}),n.jsx("button",{className:"bc-button",onClick:()=>h?.(),children:"Choose another file"})]}):!se||pe?n.jsx(`);
    }
    if(name==='Nv')text=replace(text,'n.jsx(J0,{videoFile:s.file,','n.jsx(J0,{onCancelImport:()=>o(null),videoFile:s.file,');
    seen.add(name);edits.push([node.start,node.end,text]);
  });
  if(seen.size!==10)throw new Error('Missing video adapters: '+[...seen].join(','));
  for(const [start,end,text]of edits.sort((a,b)=>b[0]-a[0]))source=source.slice(0,start)+text+source.slice(end);
  return 'import {importNativeVideo,importBundledVideo,releaseImportedVideo,videoFrameTask} from "../../video-import.mjs";\n'+source;
}
