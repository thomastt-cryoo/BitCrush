import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {isValidMp4} from '../electron/mp4.mjs';
import {electronExecutable} from './electron-runtime.mjs';
import AdmZip from 'adm-zip';
const root=path.resolve(import.meta.dirname,'..');
const executablePath=process.env.BITCRUSH_PACKAGED_EXECUTABLE||electronExecutable();
const env={...process.env,BITCRUSH_USER_DATA:fs.mkdtempSync(path.join(os.tmpdir(),'bitcrush-electron-test-'))};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({executablePath,args:process.env.BITCRUSH_PACKAGED_EXECUTABLE?[]:[path.resolve(process.env.BITCRUSH_TEST_APP_ROOT||path.join(root,'dist/electron'))],env});
const report={runtime:await app.evaluate(()=>process.versions),checks:[],errors:[]};
const check=(name,details={})=>{report.checks.push({name,passed:true,...details});console.log('PASS '+name);};
function trackHandlers(bytes){const found=[];function visit(start,end){for(let offset=start;offset+8<=end;){let size=bytes.readUInt32BE(offset),header=8;const type=bytes.toString('ascii',offset+4,offset+8);if(size===1){size=Number(bytes.readBigUInt64BE(offset+8));header=16;}if(size===0)size=end-offset;if(size<header||offset+size>end)throw new Error('Invalid MP4 box');if(['moov','trak','mdia'].includes(type))visit(offset+header,offset+size);if(type==='hdlr')found.push(bytes.toString('ascii',offset+header+8,offset+header+12));offset+=size;}}visit(0,bytes.length);return found;}
let page;
try{
 page=await app.firstWindow();page.on('pageerror',e=>report.errors.push(e.stack||e.message||String(e)));
 page.on('console',message=>{
   if(message.type()!=='error')return;
   const text=message.text().trim();
   if(text){report.errors.push(text);return;}
   // Chromium can emit an error-level console event without a diagnostic.
   const location=message.location();
   (report.emptyConsoleErrors??=[]).push(location);
   console.log('Empty Chromium console event',JSON.stringify(location));
 });
 await expect(page.locator('.studio-style')).toHaveCount(73);
 await expect(page).toHaveTitle('BitCrush Studio');
 await expect(page.locator('.studio-empty')).toBeVisible();
 await expect(page.getByText('Checking license...',{exact:true})).toHaveCount(0);
 check('Studio startup and 73-style library');
 const baseline=await app.evaluate(async({BrowserWindow})=>{const oracle=new BrowserWindow({show:false,webPreferences:{nodeIntegration:true,contextIsolation:false,sandbox:false,backgroundThrottling:false}});try{await oracle.loadURL('about:blank');return await oracle.webContents.executeJavaScript(`require(${JSON.stringify(process.cwd()+'/verification/core-probe/probe-runtime.cjs')}).runSuite('new-host-oracle')`);}finally{oracle.destroy();}});
 if(!baseline.passed)throw new Error('Original engine oracle failed: '+JSON.stringify(baseline.halftone));
 const engine=await page.evaluate(async baseline=>{
   const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).map(x=>x.toString(16).padStart(2,'0')).join('');
   const pixels=()=>{const p=new Uint8ClampedArray(64*48*4);for(let y=0;y<48;y++)for(let x=0;x<64;x++){const k=(y*64+x)*4;p[k]=(x*7+y*11)%256;p[k+1]=(x*13+y*3)%256;p[k+2]=(x*5+y*17)%256;p[k+3]=255;}return p.buffer;};
   const results=[];
   for(const test of baseline.dither.algorithms){const result=await window.electron.ditherProcess({width:64,height:48,buffer:pixels(),algorithmId:test.id,params:test.params});const hash=await sha(result.buffer);if(result.width!==test.width||result.height!==test.height||result.buffer.byteLength!==test.bytes||(test.deterministic&&hash!==test.pixelSha256))throw new Error('Dither IPC mismatch: '+test.id);results.push({id:test.id,deterministic:test.deterministic,pixelSha256:hash});}
   for(const test of baseline.halftone.cases){const result=await window.electron.halftoneProcess({width:64,height:48,buffer:pixels(),params:test.params});if(await sha(result.buffer)!==test.pixelSha256||result.width!==test.width||result.height!==test.height)throw new Error('Halftone IPC mismatch: '+test.name);}
   return results;
 },baseline);
 check('Original engines through new renderer IPC',{ditherPassed:engine.length,halftonePassed:3,deterministicComparisons:engine.filter(a=>a.deterministic).length});
 await page.screenshot({path:path.join(root,'test-results/electron-empty.png')});
 const fixture=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=96;const x=c.getContext('2d');const g=x.createLinearGradient(0,0,128,96);g.addColorStop(0,'#132744');g.addColorStop(1,'#f5cf79');x.fillStyle=g;x.fillRect(0,0,128,96);x.fillStyle='#e47d51';x.beginPath();x.arc(80,35,19,0,Math.PI*2);x.fill();return c.toDataURL('image/png').split(',')[1];});
 await page.locator('input[aria-label="Import image or video file"]').setInputFiles({name:'studio-fixture.png',mimeType:'image/png',buffer:Buffer.from(fixture,'base64')});
 await expect(page.locator('.studio-empty')).toHaveCount(0);
 await page.getByRole('button',{name:'Floyd-Steinberg',exact:true}).click();
 await expect(page.locator('.studio-style-description h1')).toHaveText('Floyd-Steinberg');
 await page.waitForTimeout(1200);
 await expect(page.locator('.studio-controls .custom-select-trigger,.studio-controls .controls-sections')).toHaveCount(0);
 await page.getByRole('spinbutton',{name:'Scale (DPI) value',exact:true}).fill('40');
 await expect(page.getByRole('slider',{name:'Scale (DPI)',exact:true})).toHaveValue('40');
 await page.getByRole('spinbutton',{name:'Scale (DPI) value',exact:true}).fill('45');
 await page.getByRole('button',{name:'Compare original',exact:true}).click();await expect(page.locator('.studio-original')).toBeVisible();
 await page.getByRole('button',{name:'Compare original',exact:true}).click();await expect(page.locator('.studio-original')).toHaveCount(0);
 await page.getByRole('button',{name:'Zoom in',exact:true}).click();await expect(page.locator('.bc-zoom')).not.toContainText('Fit');
 await page.getByRole('button',{name:'Reset zoom',exact:true}).click();
 check('Image import, redesigned controls, original comparison and zoom');
 await page.screenshot({path:path.join(root,'test-results/electron-image.png')});
 const exportDir=path.join(env.BITCRUSH_USER_DATA,'exports');fs.mkdirSync(exportDir);
 await app.evaluate(({ipcMain,session},directory)=>{const path=process.mainModule.require('node:path');ipcMain.removeHandler('show-save-dialog');ipcMain.handle('show-save-dialog',(_,options)=>({canceled:false,filePath:path.join(directory,path.basename(options.defaultPath))}));ipcMain.removeHandler('dialog:openDialog');ipcMain.handle('dialog:openDialog',()=>({canceled:false,filePaths:[directory]}));session.defaultSession.on('will-download',(_,item)=>item.setSavePath(path.join(directory,item.getFilename())));},exportDir);
 for(const format of ['png','jpeg','webp','svg']){
  await page.getByRole('combobox',{name:'Export format',exact:true}).selectOption(format);
  await page.getByRole('button',{name:'Export',exact:true}).click();
  await expect.poll(()=>fs.readdirSync(exportDir).filter(f=>f.endsWith(format==='jpeg'?'.jpg':'.'+format)).length,{timeout:20000}).toBeGreaterThan(0);
 }
 check('Original PNG, JPEG, WebP and SVG export',{files:fs.readdirSync(exportDir)});
 await page.getByRole('combobox',{name:'Export format',exact:true}).selectOption('clipboard');
 await page.getByRole('button',{name:'Export',exact:true}).click();
 await expect.poll(()=>app.evaluate(({clipboard})=>!clipboard.readImage().isEmpty())).toBe(true);check('Clipboard image export');
 await page.getByRole('button',{name:'Save preset',exact:true}).click();
 await page.getByPlaceholder('Enter a name for this preset').fill('Studio roundtrip');
 await page.locator('.save-preset-save').click();await expect(page.locator('.save-preset-modal')).toHaveCount(0);
 await page.getByRole('tab',{name:'Presets',exact:true}).click();await expect(page.locator('.studio-presets')).toContainText('Studio roundtrip');
 await page.locator('.studio-presets .preset-export').click();
 await expect.poll(()=>fs.readdirSync(exportDir).some(f=>f.endsWith('.dither-boy.preset')),{timeout:10000}).toBe(true);
 const presetPath=path.join(exportDir,fs.readdirSync(exportDir).find(f=>f.endsWith('.dither-boy.preset')));
 await page.getByRole('tab',{name:'Styles',exact:true}).click();await page.getByRole('button',{name:'Atkinson',exact:true}).click();
 await page.getByRole('tab',{name:'Presets',exact:true}).click();await page.locator('.studio-presets .preset-load').click();
 await expect(page.locator('.studio-style-description h1')).toHaveText('Floyd-Steinberg');
 await page.locator('.studio-presets .preset-file-input').setInputFiles(presetPath);
 await expect(page.locator('.studio-presets .preset-message-success')).toContainText('Successfully imported');await expect(page.locator('.studio-presets .preset-item')).toHaveCount(1);check('Original preset save, export, load and import');
 await page.getByRole('button',{name:'Effects',exact:true}).click();
 await page.getByRole('button',{name:'Add effect',exact:true}).click();
 await page.locator('.studio-controls').getByText('Tint',{exact:true}).click();
 await expect(page.locator('.studio-style-description h1')).toHaveText('Tint');
 await page.getByRole('switch',{name:'Enable Tint effect',exact:true}).check();
 await page.locator('input[aria-label="Tint color"]').fill('#d68450');
 await page.getByRole('spinbutton',{name:'Tint opacity value',exact:true}).fill('28');
 await expect(page.getByRole('slider',{name:'Tint opacity',exact:true})).toHaveValue('28');
 await page.getByRole('button',{name:'← Back to style',exact:true}).click();
 await page.getByRole('button',{name:/^Effects/}).click();
 await page.getByRole('button',{name:'Edit processing order',exact:true}).click();
 await expect(page.locator('.bc-pipeline-card')).not.toHaveCount(0);
 check('Effect picker and pipeline editor');
 await page.getByRole('button',{name:'Halftone',exact:true}).click();
 await page.getByRole('button',{name:'Enter Halftone',exact:true}).click();
 await expect(page.locator('.studio-style-description h1')).toHaveText('Halftone');
 await page.getByRole('combobox',{name:'Color mode',exact:true}).selectOption('cmyk');
 await expect(page.getByRole('combobox',{name:'Export format',exact:true}).locator('option[value="screens"]')).toHaveCount(1);
 await page.getByRole('combobox',{name:'Export format',exact:true}).selectOption('screens');await page.getByRole('button',{name:'Export',exact:true}).click();
 await expect.poll(()=>fs.readdirSync(exportDir,{recursive:true}).filter(f=>String(f).includes('_screens')&&String(f).endsWith('.svg')).length,{timeout:15000}).toBe(4);check('CMYK screens export');
 await page.waitForTimeout(800);
 await page.getByRole('button',{name:'Dither',exact:true}).click();await page.getByRole('button',{name:'Exit Halftone',exact:true}).click();
 await expect(page.locator('.studio-style-description h1')).toHaveText('Floyd-Steinberg');check('Halftone mode roundtrip');
 await page.locator('.studio-canvas-toolbar .studio-more summary').click();
 await page.getByRole('button',{name:'Rotate right',exact:true}).click();await expect(page.locator('.studio-canvas-toolbar')).toContainText('96 × 128');
 await page.locator('.studio-topbar').getByRole('button',{name:'Undo',exact:true}).click();await expect(page.locator('.studio-canvas-toolbar')).toContainText('128 × 96');check('Transform and undo');
 const batchInput=path.join(env.BITCRUSH_USER_DATA,'batch-input'),batchOutput=path.join(env.BITCRUSH_USER_DATA,'batch-output');fs.mkdirSync(batchInput);fs.mkdirSync(batchOutput);fs.writeFileSync(path.join(batchInput,'first.png'),Buffer.from(fixture,'base64'));fs.writeFileSync(path.join(batchInput,'second.png'),Buffer.from(fixture,'base64'));
 await app.evaluate(({ipcMain},paths)=>{ipcMain.removeHandler('dialog:openDialog');ipcMain.handle('dialog:openDialog',(_,options)=>({canceled:false,filePaths:[options.title==='Select Output Folder'?paths.output:paths.input]}));}, {input:batchInput,output:batchOutput});
 await page.locator('.studio-canvas-toolbar .studio-more summary').click();await page.getByRole('button',{name:'Batch export',exact:true}).click();
 await page.locator('.batch-export-modal').getByRole('button',{name:'Browse',exact:true}).click();await page.locator('.batch-export-modal').getByRole('button',{name:'Next',exact:true}).click();
 await page.locator('.batch-export-select-files-button').click();await page.getByRole('button',{name:'Start Batch Processing',exact:true}).click();
 await expect.poll(()=>fs.readdirSync(batchOutput).length,{timeout:30000}).toBe(2);check('Batch export with original shared processing');
 await page.getByRole('button',{name:'Done',exact:true}).click();
 await page.getByRole('tab',{name:'Palettes',exact:true}).click();
 await expect(page.locator('.studio-palette').first()).toBeVisible();
 await page.locator('.studio-palette').first().click();
 await expect(page.locator('.studio-controls')).not.toBeEmpty();check('Original palette library and selection');
 const paletteZip=new AdmZip();paletteZip.addFile('nested/palette.json',Buffer.from(JSON.stringify({name:'Smoke neutral',category:'Smoke',color_count:2,colors:[{r:16,g:16,b:16},{r:240,g:240,b:240}]})));const paletteZipPath=path.join(env.BITCRUSH_USER_DATA,'palettes.zip');paletteZip.writeZip(paletteZipPath);
 const imported=await page.evaluate(filePath=>window.electron.bulkImportPalettesFromZip(filePath,true),paletteZipPath);
 if(imported.saved?.length!==1||imported.failed?.length!==0)throw new Error('Native palette ZIP import failed: '+JSON.stringify(imported));
 const restored=await page.evaluate(()=>window.electron.loadLegacyPalettes());if(!restored.some(p=>p.name==='Smoke neutral'))throw new Error('Imported palette missing from local storage');
 check('Native palette ZIP import in separate BitCrush data directory');
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 await expect(page.locator('.settings-modal')).toBeVisible();
 await expect(page.getByRole('button',{name:'About this app',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Third-party licenses',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Close settings (ESC)',exact:true}).click();check('Preferences without removed branding tabs');
 await page.getByRole('button',{name:'Switch to light appearance',exact:true}).click();
 await expect(page.locator('html')).toHaveAttribute('data-studio-theme','light');
 await page.screenshot({path:path.join(root,'test-results/electron-light.png')});check('Light appearance');
 await page.getByRole('button',{name:'Switch to dark appearance',exact:true}).click();
 await page.locator('.studio-canvas-toolbar .studio-more summary').click();await page.getByRole('button',{name:'Animate image',exact:true}).click();
 await page.locator('.animation-config-modal').getByRole('button',{name:'Create Animation',exact:true}).click();
 await page.getByRole('button',{name:'Not now',exact:true}).click();
 await expect(page.getByRole('button',{name:'Add Animation',exact:true})).toBeVisible();
 await expect(page.getByRole('combobox',{name:'Export format',exact:true})).toHaveValue('mp4');
 await page.getByRole('button',{name:'Export',exact:true}).click();
 await expect.poll(()=>fs.readdirSync(exportDir).some(f=>f.endsWith('.mp4')),{timeout:90000}).toBe(true);
 await expect(page.getByRole('button',{name:'Export',exact:true})).toBeEnabled({timeout:10000});
 const animationFile=path.join(exportDir,fs.readdirSync(exportDir).find(f=>f.endsWith('.mp4'))),animationBytes=fs.readFileSync(animationFile);
 if(!isValidMp4(animationBytes)||isValidMp4(animationBytes.subarray(0,animationBytes.length-20)))throw new Error('MP4 validation failed');
 check('Image animation timeline and MP4 export');
 await page.screenshot({path:path.join(root,'test-results/electron-animation.png')});
 await page.evaluate(() => {
   window.importProbe = {loads:0, writes:0, mounts:0, terminated:0, hold:false, extracting:false};
   window.Worker = class extends Worker {
     constructor(url, options) {
       super(url, options);
       this.codec = String(url).endsWith('/worker-DYSz7Krg.js');
     }
     postMessage(message, ...options) {
       const probe = window.importProbe;
       if (this.codec) {
         if (message.type === 'LOAD') probe.loads++;
         if (message.type === 'WRITE_FILE') probe.writes++;
         if (message.type === 'MOUNT') probe.mounts++;
         if (probe.hold && message.type === 'EXEC' && message.data.args.includes('frame_%06d.png')) {
           probe.extracting = true;
           return;
         }
       }
       super.postMessage(message, ...options);
     }
     terminate() {
       if (this.codec) window.importProbe.terminated++;
       super.terminate();
     }
   };
 });
 await page.locator('input[aria-label="Import image or video file"]').setInputFiles(path.join(root,'tests/fixtures/one-second.mp4'));
 await page.getByRole('button',{name:'No',exact:true}).click();
 await expect(page.getByText('Importing Video',{exact:true})).toHaveCount(0,{timeout:45000});
 await page.getByRole('button',{name:'Next frame',exact:true}).click();await page.getByRole('button',{name:'Previous frame',exact:true}).click();
 const bundledImport=await page.evaluate(() => window.importProbe);
 expect(bundledImport).toMatchObject({loads:1,mounts:1,writes:0,terminated:1});
 check('Offline video import uses one codec and mounts the source file',{codecLoads:bundledImport.loads,fullInputWrites:bundledImport.writes});
 await page.getByRole('button',{name:'Play',exact:true}).click();await page.waitForTimeout(200);await page.getByRole('button',{name:'Pause',exact:true}).click();
 await page.getByRole('button',{name:'Export',exact:true}).click();
 await expect.poll(()=>fs.readdirSync(exportDir).filter(f=>f.endsWith('.mp4')).length,{timeout:90000}).toBe(2);
 await expect(page.getByRole('button',{name:'Export',exact:true})).toBeEnabled({timeout:10000});
 const videoPath=path.join(exportDir,fs.readdirSync(exportDir).find(f=>f.endsWith('.mp4')&&path.join(exportDir,f)!==animationFile));
 const videoBytes=fs.readFileSync(videoPath),tracks=trackHandlers(videoBytes);
 if(!isValidMp4(videoBytes)||!tracks.includes('vide')||!tracks.includes('soun'))throw new Error('Video or audio track missing from encoded MP4');
 const videoMetadata=await page.evaluate(async filePath=>{const result=await window.electron.readFile(filePath);if(!result.success)throw new Error(result.error);const url=URL.createObjectURL(new Blob([result.data],{type:'video/mp4'}));const v=document.createElement('video');v.muted=true;try{return await new Promise((resolve,reject)=>{v.onloadedmetadata=()=>resolve({width:v.videoWidth,height:v.videoHeight,duration:v.duration});v.onerror=()=>reject(new Error('Exported MP4 cannot be decoded'));v.src=url;});}finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}},videoPath);
 if(videoMetadata.width!==160||videoMetadata.height!==96||!Number.isFinite(videoMetadata.duration))throw new Error('Exported video dimensions or duration invalid');
 check('Video import and offline MP4 export with audio',{tracks,videoMetadata,sha256:crypto.createHash('sha256').update(videoBytes).digest('hex')});
 await page.screenshot({path:path.join(root,'test-results/electron-video.png')});
 await page.locator('.studio-canvas-toolbar .studio-more summary').click();await page.getByRole('button',{name:'Export timeline session',exact:true}).click();
 await expect.poll(()=>fs.readdirSync(exportDir).filter(f=>f.endsWith('.json')).length,{timeout:10000}).toBe(1);
 const sessionPath=path.join(exportDir,fs.readdirSync(exportDir).find(f=>f.endsWith('.json')));const session=JSON.parse(fs.readFileSync(sessionPath,'utf8'));
 await page.locator('input[aria-label="Import timeline session JSON file"]').setInputFiles(sessionPath);
 await expect(page.locator('.studio-status')).toContainText('Loaded session');check('Timeline session export and import',{sessionType:session.type});
 // Hold the extraction request so cancel must terminate the worker to finish.
 await page.evaluate(() => { window.importProbe.hold = true; });
 const halted=page.locator('input[aria-label="Import image or video file"]');
 const file=path.join(root,'tests/fixtures/one-second.mp4');
 await halted.setInputFiles({name:'cancelled.mp4',mimeType:'video/mp4',buffer:fs.readFileSync(file)});
 await page.getByRole('button',{name:'No',exact:true}).click();
 await expect.poll(() => page.evaluate(() => window.importProbe.extracting)).toBe(true);
 const terminatedBefore=await page.evaluate(() => window.importProbe.terminated);
 await page.getByRole('button',{name:'Cancel import',exact:true}).click();
 await expect(page.getByRole('button',{name:'Choose media',exact:true})).toBeVisible();
 await expect.poll(() => page.evaluate(() => window.importProbe.terminated)).toBe(terminatedBefore+1);
 await page.evaluate(() => { window.importProbe.hold = false; });
 await halted.setInputFiles(animationFile);
 await page.getByRole('button',{name:'No',exact:true}).click();
 await expect(page.getByRole('button',{name:'Next frame',exact:true})).toBeVisible({timeout:45000});
 await expect(page.getByRole('alert')).toHaveCount(0);
 check('Canceling offline extraction stops its worker and a silent video can be imported next');
 if(report.errors.length)throw new Error(report.errors.join('\n'));
 report.passed=true;
}catch(error){report.passed=false;report.failure=error.stack;report.lastScreen=await page?.locator('body').innerText().catch(()=>null);await page?.screenshot({path:path.join(root,'test-results/electron-failure.png')}).catch(()=>{});console.error(error);console.error(JSON.stringify({errors:report.errors,lastScreen:report.lastScreen?.slice(-2500)}));process.exitCode=1;}
finally{fs.mkdirSync(path.join(root,'test-results'),{recursive:true});fs.writeFileSync(path.join(root,'test-results/electron-smoke.json'),JSON.stringify(report,null,2));await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close();}
